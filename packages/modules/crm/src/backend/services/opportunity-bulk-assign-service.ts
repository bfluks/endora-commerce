import { randomUUID } from 'node:crypto';
import type { EntityManager } from '@mikro-orm/postgresql';
import {
  ERROR_CODES,
  planReassignmentDigest,
  reassignmentResult,
  type AdminUserReadPort,
  type AdminUserRecord,
  type HandoverReason,
  type PermissionReadPort,
  type QuoteRequestCommandPort,
  type ReassignmentRecordResult,
  type ReassignmentResult,
  type RecordSelectionAssignRequest,
} from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';
import { ModuleDisabledError } from '@endora-commerce/platform/kernel';
import type { AdminReach } from './admin-reach.js';
import { crmNotificationText, type CrmNotifier } from './crm-notifier.js';
import type { CrmQuoteRequests } from './crm-quote-requests.js';
import { loadOpportunity } from './opportunity-access.js';
import {
  actingAdminUserId,
  isActiveAdministrator,
  type OpportunityAssignmentService,
  type OpportunityReassignment,
} from './opportunity-assignment-service.js';
import type { QuoteLedGuard } from './quote-led-guard.js';

/** The record type Opportunities are counted under in every result and bell entry (`RECORD_HANDOVER_BUILTIN_ORDER`). */
export const OPPORTUNITY_RECORD_TYPE = 'crm_opportunity';
/** The bell's kind for both entries of a selection action on Opportunities. */
export const OPPORTUNITY_BULK_ASSIGN_NOTIFICATION_KIND = 'crm.opportunity.bulk_assigned';
/** Where the recipient finds the Opportunities that came: the list filtered by assignee (research R-13). */
export const OPPORTUNITY_BULK_ASSIGN_LINK_PATH = '/crm/opportunities?assignee=me';

const RFQ_HANDLE_PERMISSION = 'rfqs:handle';

export interface OpportunityBulkAssignServiceDeps {
  readonly emFactory: () => EntityManager;
  readonly assignment: () => Pick<OpportunityAssignmentService, 'reassign'>;
  /** Which of the Opportunities are an active quote's: the mode on and `quote_requests` present. */
  readonly quoteLed: Pick<QuoteLedGuard, 'activeQuotesOf'>;
  /** `quote_requests`' write port (`refuses-without`); asked only after `isPresent('quote_requests')`. */
  readonly quotes: Pick<QuoteRequestCommandPort, 'reassign'>;
  /** The quote as the actor may see it; asked only after `isPresent('quote_requests')`. */
  readonly quoteRecords: Pick<CrmQuoteRequests, 'findRecord'>;
  readonly adminUsers: Pick<AdminUserReadPort, 'findById' | 'findByIds'>;
  readonly permissions: Pick<PermissionReadPort, 'listPermissions'>;
  /** Whether another administrator may reach an Organization. */
  readonly canReach: AdminReach;
  readonly notifier: CrmNotifier;
  readonly isPresent: (moduleId: string) => boolean;
  readonly log: { warn: (context: Record<string, unknown>, message: string) => void };
  /** Who is acting; the administrator of the tenant context when absent. */
  readonly actor?: () => string | null;
}

interface Moved {
  readonly recordType: string;
  readonly recordId: string;
  readonly replacedAdminUserIds: readonly string[];
  /** Whom the bell may count it for: the Organization the recipient has to reach. */
  readonly organizationId: string;
}

/** The answer to one ticked Opportunity, and what the bell needs to know if it moved. */
interface RecordAnswer {
  readonly answer: ReassignmentRecordResult;
  readonly moved?: Moved;
}

function holds(permissions: readonly string[], code: string): boolean {
  return permissions.includes('*') || permissions.includes(code);
}

/**
 * `specs/228-bulk-owner-reassignment/` (US1, US5; FR-011 to FR-013; research R-10, R-13) —
 * `POST /api/v1/admin/crm/opportunities/bulk/assign`: the ticked Opportunities of one page to one
 * person. Shaped as the quotes' bulk action (`quote-bulk-assign-service.ts` of `quote_requests`):
 * **per record, not all-or-nothing**, one operation id for the whole action, one bell entry per
 * person after the last record.
 *
 * - **The recipient is judged first, once**: inactive, removed or unknown is `422
 *   CRM_ASSIGNEE_INVALID` for the whole request, before anything is read or written. Whether they
 *   reach an Opportunity's customer is the record's own answer.
 * - **One answer for hidden, deleted and unknown ids** (FR-024): the one `404` of
 *   `loadOpportunity`, read before anything else about the record, becomes `not_available`.
 * - **A paired Opportunity** (quote-led mode) is moved by writing only its quote, through
 *   `quoteRequestCommandPort.reassign`, with the holder the screen showed and `orUnassigned` (a
 *   quote nobody holds goes to the recipient too); the Opportunity then follows by the existing
 *   `rfq.assigned.v1` and is answered `moved` with `follows` (FR-011, FR-012). **The port checks
 *   no permission**: the actor's `rfqs:handle` is asked here. Without it, with the quote hidden
 *   from the actor, and with `quote_requests` off, the answer is the same
 *   `follows_quote_not_changeable`, and none carries the quote's id or number (FR-013). A quote
 *   two ticked Opportunities share is written once.
 */
export class OpportunityBulkAssignService {
  constructor(private readonly deps: OpportunityBulkAssignServiceDeps) {}

  async assign(body: RecordSelectionAssignRequest): Promise<ReassignmentResult> {
    const actor = (this.deps.actor ?? actingAdminUserId)();
    // Never the system's reach in place of a person's: an action with nobody behind it is refused.
    if (actor === null) throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'An administrator is required.');
    const recipient = await this.deps.adminUsers.findById(body.toAdminUserId);
    if (!isActiveAdministrator(recipient)) {
      throw new HttpError(422, ERROR_CODES.CRM_ASSIGNEE_INVALID, 'The assignee is not an active administrator of this platform.');
    }

    const operationId = randomUUID();
    const quotesOf = await this.deps.quoteLed.activeQuotesOf(this.deps.emFactory(), body.records.map((record) => record.id));
    const may = quotesOf.size > 0 ? await this.#quotePermissions(actor, body.toAdminUserId) : { actor: false, recipient: false };
    /** The answer a quote got, by its id: a quote two ticked Opportunities share is written once. */
    const quoteAnswers = new Map<string, OpportunityReassignment>();
    const answers: ReassignmentRecordResult[] = [];
    const moved: Moved[] = [];
    for (const [index, record] of body.records.entries()) {
      try {
        const { answer, moved: change } = await this.#one(record, body.toAdminUserId, operationId, quotesOf, may, quoteAnswers);
        answers.push(answer);
        if (change) moved.push(change);
      } catch (err) {
        if (err instanceof ModuleDisabledError) {
          // Nothing moved yet: the request ends as a single assignment would. Once a record has
          // moved and committed, failing the request would hide it: this record and every one
          // after it could not be changed, and the people concerned hear about what moved.
          if (moved.length === 0) throw err;
          this.deps.log.warn(
            { err, opportunityId: record.id, operationId, notTried: body.records.length - index },
            'crm: a module was switched off during a bulk assignment; the rest of it was not changed',
          );
          for (const rest of body.records.slice(index)) answers.push({ id: rest.id, outcome: 'skipped', reason: 'could_not_change' });
          break;
        }
        answers.push({ id: record.id, outcome: 'skipped', reason: this.#reasonFor(err, record.id, operationId) });
      }
    }

    await this.#tell(actor, recipient, moved);
    return reassignmentResult(operationId, answers);
  }

  async #one(
    record: RecordSelectionAssignRequest['records'][number],
    toAdminUserId: string,
    operationId: string,
    quotesOf: ReadonlyMap<string, { id: string }>,
    may: { actor: boolean; recipient: boolean },
    quoteAnswers: Map<string, OpportunityReassignment>,
  ): Promise<RecordAnswer> {
    // The Opportunity first, through the actor's scope: hidden, deleted and unknown throw one 404
    // here, before anything about its quote is looked at.
    const visible = await loadOpportunity(this.deps.emFactory(), record.id);
    const quote = quotesOf.get(record.id);
    if (!quote) {
      const answer = await this.deps.assignment().reassign(record.id, {
        toAdminUserId,
        expectedAdminUserId: record.expectedAdminUserId,
        operationId,
      });
      return this.#answer(record.id, answer, {
        recordType: OPPORTUNITY_RECORD_TYPE,
        recordId: record.id,
        replacedAdminUserIds: answer.outcome === 'moved' && answer.previousAdminUserId ? [answer.previousAdminUserId] : [],
        organizationId: visible.organizationId,
      });
    }

    let answer = quoteAnswers.get(quote.id);
    if (answer === undefined) {
      answer = await this.#viaQuote(quote.id, record.expectedAdminUserId, toAdminUserId, operationId, may);
      quoteAnswers.set(quote.id, answer);
    }
    const holder = visible.assignedAdminUserId ?? null;
    return this.#answer(
      record.id,
      answer,
      {
        recordType: OPPORTUNITY_RECORD_TYPE,
        recordId: record.id,
        // The Opportunity's holder is the person it is taken from once it follows.
        replacedAdminUserIds: holder !== null && holder !== toAdminUserId ? [holder] : [],
        organizationId: visible.organizationId,
      },
      true,
    );
  }

  #answer(id: string, answer: OpportunityReassignment, change: Moved, follows = false): RecordAnswer {
    if (answer.outcome === 'skipped') return { answer: { id, outcome: 'skipped', reason: answer.reason } };
    if (answer.outcome === 'unchanged') return { answer: { id, outcome: 'unchanged' } };
    return { answer: { id, outcome: 'moved', ...(follows ? { follows: true as const } : {}) }, moved: change };
  }

  /**
   * A paired Opportunity's move: its quote's, under the quote's permission and the quote's rules
   * for the recipient (FR-011). Every way the actor cannot change the quote is one answer (FR-013).
   */
  async #viaQuote(
    quoteRequestId: string,
    expectedAdminUserId: string | null,
    toAdminUserId: string,
    operationId: string,
    may: { actor: boolean; recipient: boolean },
  ): Promise<OpportunityReassignment> {
    const notChangeable: OpportunityReassignment = { outcome: 'skipped', reason: 'follows_quote_not_changeable' };
    if (!may.actor || !this.deps.isPresent('quote_requests')) return notChangeable;
    try {
      if (!may.recipient) {
        // The recipient may not take quotes. Said only of a quote the actor sees: of one they do
        // not, the answer stays the one every other way of not changing it gets.
        const seen = await this.deps.quoteRecords.findRecord(quoteRequestId);
        return seen ? { outcome: 'skipped', reason: 'recipient_no_record_access' } : notChangeable;
      }
      return await this.deps.quotes.reassign(quoteRequestId, {
        toAdminUserId,
        operationId,
        expectedAdminUserId,
        orUnassigned: true,
      });
    } catch (err) {
      // A quote the actor may not see is the port's one 404, as an unknown id is.
      if (err instanceof HttpError && err.statusCode === 404) return notChangeable;
      // `quote_requests` switched off on the way is the state "off", answered as off; any other
      // module switched off is the request's (see the loop).
      if (err instanceof ModuleDisabledError && !this.deps.isPresent('quote_requests')) return notChangeable;
      throw err;
    }
  }

  async #quotePermissions(actor: string, recipient: string): Promise<{ actor: boolean; recipient: boolean }> {
    const [actorHeld, recipientHeld] = await Promise.all([
      this.deps.permissions.listPermissions(actor),
      this.deps.permissions.listPermissions(recipient),
    ]);
    return { actor: holds(actorHeld, RFQ_HANDLE_PERMISSION), recipient: holds(recipientHeld, RFQ_HANDLE_PERMISSION) };
  }

  /**
   * A refusal as a reason. A `404` is the one path of a hidden, a deleted and an unknown
   * Opportunity. A switched-off module never reaches here (see the loop). Anything else is logged
   * in full and reported as "could not be changed, try again"; the record was not written, because
   * every refusal is decided before the write and a throw rolls the Command back.
   */
  #reasonFor(err: unknown, opportunityId: string, operationId: string): HandoverReason {
    if (err instanceof HttpError && err.statusCode === 404 && err.code === ERROR_CODES.CRM_OPPORTUNITY_NOT_FOUND) return 'not_available';
    this.deps.log.warn({ err, opportunityId, operationId }, 'crm: an opportunity of a bulk assignment could not be changed');
    return 'could_not_change';
  }

  /**
   * The bell entries of the action (FR-030): one for the recipient, one per person replaced, none
   * for the actor or for anybody inactive or removed. The recipient's count holds what they reach.
   * **Nothing here fails the request**: the records have committed, so a failure — reading the
   * people included — is logged in full and the answer still goes out.
   */
  async #tell(actor: string, recipient: AdminUserRecord, moved: readonly Moved[]): Promise<void> {
    if (moved.length === 0) return;
    try {
      await this.#tellUnguarded(actor, recipient, moved);
    } catch (err) {
      // Decided here, `ModuleDisabledError` included: an owner switched off on the way is logged
      // like any other failure, because the records have committed and the answer must say so.
      this.deps.log.warn(
        { err, moduleDisabled: err instanceof ModuleDisabledError, operationKind: OPPORTUNITY_BULK_ASSIGN_NOTIFICATION_KIND, moved: moved.length },
        'crm: the bell entries of a bulk assignment were not written',
      );
    }
  }

  async #tellUnguarded(actor: string, recipient: AdminUserRecord, moved: readonly Moved[]): Promise<void> {
    if (!this.deps.isPresent('admin_notifications')) return;
    const replacedIds = [...new Set(moved.flatMap((record) => record.replacedAdminUserIds))];
    const people = replacedIds.length > 0 ? await this.deps.adminUsers.findByIds(replacedIds) : [];
    const byId = new Map(people.map((person) => [person.id, person]));
    const reached = new Map<string, boolean>();
    const visibleToRecipient = new Set<string>();
    for (const record of moved) {
      let reach = reached.get(record.organizationId);
      if (reach === undefined) {
        reach = await this.deps.canReach(recipient.id, record.organizationId);
        reached.set(record.organizationId, reach);
      }
      if (reach) visibleToRecipient.add(`${record.recordType}:${record.recordId}`);
    }
    const plan = planReassignmentDigest({
      actorAdminUserId: actor,
      recipient: { adminUserId: recipient.id, active: isActiveAdministrator(recipient) },
      replaced: replacedIds.filter((id) => byId.has(id)).map((id) => ({ adminUserId: id, active: isActiveAdministrator(byId.get(id)) })),
      moved,
      visibleToRecipient,
    });
    const recipientName = `${recipient.firstName} ${recipient.lastName}`.trim();
    for (const entry of plan) {
      const opportunities = entry.counts.get(OPPORTUNITY_RECORD_TYPE) ?? 0;
      try {
        await this.deps.notifier.notify({
          kind: OPPORTUNITY_BULK_ASSIGN_NOTIFICATION_KIND,
          targetAdminUserId: entry.adminUserId,
          linkPath: entry.role === 'recipient' ? OPPORTUNITY_BULK_ASSIGN_LINK_PATH : null,
          ...(entry.role === 'recipient'
            ? crmNotificationText.bulkAssignedRecipient(opportunities)
            : crmNotificationText.bulkAssignedReplaced(opportunities, recipientName)),
        });
      } catch (err) {
        if (err instanceof ModuleDisabledError) {
          this.deps.log.warn({ err, operationKind: OPPORTUNITY_BULK_ASSIGN_NOTIFICATION_KIND }, 'crm: the bell was switched off during a bulk assignment');
          return;
        }
        this.deps.log.warn({ err, operationKind: OPPORTUNITY_BULK_ASSIGN_NOTIFICATION_KIND }, 'crm: a bulk assignment bell entry was not written');
      }
    }
  }
}
