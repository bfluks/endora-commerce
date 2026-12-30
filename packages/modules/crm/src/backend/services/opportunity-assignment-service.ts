import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import {
  CRM_EVENTS,
  ERROR_CODES,
  type AdminUserReadPort,
  type AdminUserRecord,
  type HandoverJournal,
  type HandoverMoveResult,
  type OpportunityAssignedEvent,
  type OpportunityDocumentKind,
  type SalesRepAssignmentPort,
} from '@endora-commerce/contracts';
import { withCallerOptions, type CallerOptions, type CommandBus } from '@endora-commerce/platform/commands';
import { HttpError } from '@endora-commerce/platform/http';
import { getTenantContext } from '@endora-commerce/platform/tenancy';
import { randomUUID } from 'crypto';
import { pickDefaultAssignee } from '../domain/default-assignee.js';
import type { AdminReach } from './admin-reach.js';
import { crmNotificationText, tellAfterCommit, type CrmNotifier } from './crm-notifier.js';
import type { QuoteLedGuard } from './quote-led-guard.js';

/** `reassign`'s answer, and who held the Opportunity before, for the bell entry of the person replaced. */
export type OpportunityReassignment = HandoverMoveResult & { readonly previousAdminUserId?: string | null };

export interface OpportunityReassignInput {
  readonly toAdminUserId: string;
  /** The holder the caller showed; `null` = nobody. */
  readonly expectedAdminUserId: string | null;
  readonly operationId: string;
  readonly journal?: HandoverJournal<EntityManager> | undefined;
}

/** A refusal of quote-led mode, which `reassign` answers as a reason rather than throws. */
function isQuoteLedRefusal(err: unknown): boolean {
  return err instanceof HttpError && err.code === ERROR_CODES.CRM_QUOTE_LED_MANAGED;
}
import { loadOpportunity } from './opportunity-access.js';

export interface OpportunityAssignmentServiceDeps {
  /** `specs/209-quote-led-crm/` research R-10 — a quote's owner follows the quote. */
  quoteLed?: Pick<QuoteLedGuard, 'refuseForQuote'>;
  emFactory: () => EntityManager;
  commandBus: CommandBus;
  /** Ports of other modules — lazy, resolved per call, never captured. */
  salesReps: SalesRepAssignmentPort;
  adminUsers: AdminUserReadPort;
  notifier: CrmNotifier;
  /** Whether another administrator may reach an Organization. */
  canReach: AdminReach;
}

/** An administrator who may hold an Opportunity: known, not deleted, not deactivated. */
export function isActiveAdministrator(admin: AdminUserRecord | null | undefined): admin is AdminUserRecord {
  return Boolean(admin) && admin!.status === 'active' && admin!.deletedAt === null;
}

/** The administrator behind the current request, or `null` for the system. */
export function actingAdminUserId(): string | null {
  const actor = getTenantContext()?.actor;
  return actor?.kind === 'admin' && actor.id ? actor.id : null;
}

export function assignedEvent(change: {
  opportunityId: string;
  organizationId: string;
  assignedAdminUserId: string | null;
  previousAdminUserId: string | null;
}): { eventName: string; payload: OpportunityAssignedEvent } {
  return {
    eventName: CRM_EVENTS.ASSIGNED,
    payload: { eventId: randomUUID(), occurredAt: new Date().toISOString(), ...change },
  };
}

/**
 * Who holds an Opportunity (`contracts/admin-api.md` §5; research R-9).
 *
 * Any active administrator may be the assignee. **The assignee decides nothing
 * about visibility** — that is the tenant scope's — so assigning an Opportunity
 * to somebody who cannot reach its Organization does not show it to them.
 *
 * The Sales Reps of an Organization are `organizations`' relation, read through
 * its port; this module keeps no copy of it.
 */
export class OpportunityAssignmentService {
  constructor(private readonly deps: OpportunityAssignmentServiceDeps) {}

  /**
   * The assignee a new Opportunity of `organizationId` gets when the request
   * names none: see {@link pickDefaultAssignee}.
   */
  async resolveDefault(organizationId: string, creatorAdminUserId: string | null): Promise<string | null> {
    const assignments = await this.deps.salesReps.listForOrganization(organizationId);
    if (assignments.length === 0) return null;
    const admins = await this.deps.adminUsers.findByIds([
      ...new Set(assignments.map((assignment) => assignment.adminUserId)),
    ]);
    return pickDefaultAssignee({
      assignments,
      activeAdminUserIds: new Set(admins.filter(isActiveAdministrator).map((admin) => admin.id)),
      creatorAdminUserId,
    });
  }

  /** {@link assertAssignable} as an answer, for a caller that falls back rather than refuses. */
  async isAssignable(adminUserId: string, organizationId: string): Promise<boolean> {
    const admin = await this.deps.adminUsers.findById(adminUserId);
    return isActiveAdministrator(admin) && (await this.deps.canReach(adminUserId, organizationId));
  }

  /**
   * 422 `CRM_ASSIGNEE_INVALID` unless `adminUserId` names an active
   * administrator who may reach `organizationId` — an Opportunity is not given
   * to somebody who cannot open it.
   */
  async assertAssignable(adminUserId: string, organizationId: string): Promise<void> {
    const admin = await this.deps.adminUsers.findById(adminUserId);
    if (!isActiveAdministrator(admin) || !(await this.deps.canReach(adminUserId, organizationId))) {
      throw new HttpError(
        422,
        ERROR_CODES.CRM_ASSIGNEE_INVALID,
        'The assignee is not an active administrator of this platform.',
      );
    }
  }

  /**
   * Assign, reassign or (with `null`) unassign. One Command, announced once
   * with the previous assignee; naming the assignee the Opportunity already has
   * writes nothing. The new assignee is told afterwards. `caller` is
   * `opportunityCommandPort`'s `source` and `extensions`, absent on the route.
   */
  async assign(opportunityId: string, adminUserId: string | null, caller: CallerOptions = {}): Promise<void> {
    // The parent first: an Opportunity the caller cannot see is a 404 before
    // the assignee is looked at.
    const visible = await loadOpportunity(this.deps.emFactory(), opportunityId);
    if (adminUserId !== null) await this.assertAssignable(adminUserId, visible.organizationId);

    const change = await this.deps.commandBus.run(withCallerOptions({
      action: 'crm.opportunity.assign',
      objectType: 'crm_opportunity',
      objectId: opportunityId,
      run: async ({ em }) => {
        await this.deps.quoteLed?.refuseForQuote(em, opportunityId, 'owner');
        const opportunity = await loadOpportunity(em, opportunityId, {
          lockMode: LockMode.PESSIMISTIC_WRITE,
        });
        const previousAdminUserId = opportunity.assignedAdminUserId ?? null;
        if (previousAdminUserId === adminUserId) return { result: null, skipAudit: true };
        opportunity.assignedAdminUserId = adminUserId;
        opportunity.version += 1;
        return {
          result: {
            opportunityId: opportunity.id,
            organizationId: opportunity.organizationId,
            number: opportunity.number,
            title: opportunity.title,
            assignedAdminUserId: adminUserId,
            previousAdminUserId,
          },
          before: { assignedAdminUserId: previousAdminUserId },
          after: { assignedAdminUserId: adminUserId },
        };
      },
      event: (result) => (result ? assignedEvent(result) : undefined),
    }, caller));
    if (change) await this.notifyAssigned(change);
  }

  /**
   * `specs/228-bulk-owner-reassignment/` (research R-10) — `crm.opportunity.assign` as a change of
   * the responsible person: the bulk action's write of one Opportunity. The single route keeps
   * {@link assign}. Same action, same event, same visibility read; it differs in that it
   *
   * - states whom it expects to hold the Opportunity, and one held by anybody else is `skipped`
   *   `no_longer_held`, so a change made after the confirmation is not overwritten (FR-019);
   * - answers `unchanged` for the recipient's own Opportunity, with no version, entry or event (FR-006);
   * - answers a recipient who cannot reach the Organization as a reason on this record, and an
   *   Opportunity that follows its quote as `follows_quote_not_changeable`: whether the recipient
   *   is an active administrator at all is the caller's question, asked once;
   * - carries the action's `operationId` in the after-state, and calls `journal` on a move;
   * - **tells nobody**: the caller writes one bell entry per person for the whole action (FR-030).
   *
   * An Opportunity the caller cannot see throws the one `404` of {@link loadOpportunity}, before its
   * holder is read: the caller turns that into its one answer for hidden, deleted and unknown ids.
   */
  async reassign(
    opportunityId: string,
    input: OpportunityReassignInput,
    caller: CallerOptions = {},
  ): Promise<OpportunityReassignment> {
    await loadOpportunity(this.deps.emFactory(), opportunityId);
    type Change = Parameters<typeof assignedEvent>[0];
    const nothingWritten = (answer: OpportunityReassignment) => ({
      result: { answer, change: null as Change | null },
      skipAudit: true as const,
    });
    const { answer } = await this.deps.commandBus.run(withCallerOptions<{ answer: OpportunityReassignment; change: Change | null }>({
      action: 'crm.opportunity.assign',
      objectType: 'crm_opportunity',
      objectId: opportunityId,
      run: async ({ em }) => {
        try {
          await this.deps.quoteLed?.refuseForQuote(em, opportunityId, 'owner');
        } catch (err) {
          if (!isQuoteLedRefusal(err)) throw err;
          return nothingWritten({ outcome: 'skipped', reason: 'follows_quote_not_changeable' });
        }
        // Lock, then ask: who holds it is decided on the row as the lock reads it.
        const opportunity = await loadOpportunity(em, opportunityId, { lockMode: LockMode.PESSIMISTIC_WRITE });
        const holder = opportunity.assignedAdminUserId ?? null;
        if (holder === input.toAdminUserId) return nothingWritten({ outcome: 'unchanged' });
        if (holder !== input.expectedAdminUserId) return nothingWritten({ outcome: 'skipped', reason: 'no_longer_held' });
        if (!(await this.deps.canReach(input.toAdminUserId, opportunity.organizationId))) {
          return nothingWritten({ outcome: 'skipped', reason: 'recipient_no_customer_access' });
        }
        opportunity.assignedAdminUserId = input.toAdminUserId;
        opportunity.version += 1;
        await em.flush();
        await input.journal?.(em, { recordId: opportunity.id, restore: { previousHolder: holder } });
        return {
          result: {
            answer: { outcome: 'moved', previousAdminUserId: holder } as OpportunityReassignment,
            change: <Change | null>{
              opportunityId: opportunity.id,
              organizationId: opportunity.organizationId,
              assignedAdminUserId: input.toAdminUserId,
              previousAdminUserId: holder,
            },
          },
          before: { assignedAdminUserId: holder },
          after: { assignedAdminUserId: input.toAdminUserId, operationId: input.operationId },
        };
      },
      event: (result) => (result.change ? assignedEvent(result.change) : undefined),
    }, caller));
    return answer;
  }

  /**
   * Tell the new assignee — after the commit that made them the assignee.
   * Nobody is told about taking an Opportunity themselves, or about one that
   * was left without an assignee — and nobody who cannot reach its
   * Organization. The entry names the Opportunity by its number alone: a bell
   * is read outside the tenant scope.
   */
  /**
   * `specs/193-admin-form-extensions/` D-300.60 — tell the Organization's
   * default Sales Rep that a placed document has no Opportunity because a
   * field rule refused it. Through the assignment notice's channel, after the
   * refusal: nothing was written, so a notice that cannot be written is
   * tolerated as one about a committed change is. Nobody to tell (no Sales
   * Rep, or one who cannot reach the Organization) tells nobody.
   */
  async notifyAutomaticCreationRefused(refusal: {
    organizationId: string;
    assignedAdminUserId: string | null;
    document: { kind: OpportunityDocumentKind; id: string; number?: string };
  }): Promise<void> {
    const rep = refusal.assignedAdminUserId;
    // No default Sales Rep: nobody is told, and the warn log is the record.
    if (rep === null) return;
    const { document } = refusal;
    await tellAfterCommit(document.id, async () => {
      if (!(await this.deps.canReach(rep, refusal.organizationId))) return;
      // With the bell off the notifier answers `not-present`, and the warn log is again the record.
      const documentNumber = document.number ?? document.id;
      await this.deps.notifier.notify({
        kind: 'opportunity_auto_create_refused',
        targetAdminUserId: rep,
        documentKind: document.kind,
        documentId: document.id,
        documentNumber,
        organizationId: refusal.organizationId,
        ...crmNotificationText.opportunityAutoCreateRefused(documentNumber),
      });
    });
  }

  async notifyAssigned(assignment: {
    opportunityId: string;
    organizationId: string;
    number: string;
    assignedAdminUserId: string | null;
  }): Promise<void> {
    const assignee = assignment.assignedAdminUserId;
    if (assignee === null || assignee === actingAdminUserId()) return;
    await tellAfterCommit(assignment.opportunityId, async () => {
      if (!(await this.deps.canReach(assignee, assignment.organizationId))) return;
      await this.deps.notifier.notify({
        kind: 'crm.opportunity.assigned',
        targetAdminUserId: assignee,
        opportunityId: assignment.opportunityId,
        ...crmNotificationText.assigned(assignment.number),
      });
    });
  }
}
