import { randomUUID } from 'node:crypto';
import type { EntityManager } from '@mikro-orm/postgresql';
import {
  ERROR_CODES,
  planReassignmentDigest,
  reassignmentResult,
  type AdminNotificationMessage,
  type AdminNotificationRecordPort,
  type AdminUserReadPort,
  type AdminUserRecord,
  type HandoverReason,
  type ReassignmentRecordResult,
  type ReassignmentResult,
  type RecordSelectionHolders,
  type RecordSelectionReplaceRequest,
} from '@endora-commerce/contracts';
import type { CommandBus } from '@endora-commerce/platform/commands';
import { HttpError } from '@endora-commerce/platform/http';
import { ModuleDisabledError } from '@endora-commerce/platform/kernel';
import { makeReplaceSalesRepsCommand, salesRepNotEligible } from '../commands/sales-rep-assignment.commands.js';

/** The record type organisations are counted under in every result and bell entry. */
export const ORGANIZATION_RECORD_TYPE = 'organization';
/** The bell's kind for both entries of a replacement on organisations. */
export const ORGANIZATION_BULK_REPLACE_NOTIFICATION_KIND = 'organizations.bulk_sales_reps_replaced';
/** The organisation list has no filter by representative, so the recipient's link is the whole list (R-13, F-9). */
export const ORGANIZATION_BULK_REPLACE_LINK_PATH = '/organizations';

export interface SalesRepBulkServiceDeps {
  readonly emFactory: () => EntityManager;
  readonly commandBus: Pick<CommandBus, 'run'>;
  readonly adminUsers: Pick<AdminUserReadPort, 'findById' | 'findByIds'>;
  /** `adminNotificationRecordPort`, resolved only after `isPresent('admin_notifications')` answered yes. */
  readonly bell: () => Pick<AdminNotificationRecordPort, 'record'>;
  readonly isPresent: (moduleId: string) => boolean;
  readonly log?: { warn: (context: Record<string, unknown>, message: string) => void } | undefined;
}

interface Moved {
  readonly recordType: string;
  readonly recordId: string;
  readonly replacedAdminUserIds: readonly string[];
}

const isActive = (admin: AdminUserRecord | null | undefined): admin is AdminUserRecord =>
  admin !== null && admin !== undefined && admin.status === 'active' && admin.deletedAt === null;
const nameOf = (admin: AdminUserRecord): string => `${admin.firstName} ${admin.lastName}`.trim();

/**
 * `specs/228-bulk-owner-reassignment/` (US4, US5; FR-002 to FR-005, FR-018, FR-019, FR-024, FR-030;
 * research R-9, R-13, R-17) — the selection action on organisations: replace the ticked
 * representatives of each ticked organisation with one person.
 *
 * - **The recipient is judged first, once**: inactive, removed or unknown is
 *   `422 ORGANIZATION_SALES_REP_NOT_ELIGIBLE` for the whole request, before anything is written.
 * - **Per record, not all-or-nothing**: each organisation is its own `organization.sales_rep_replace`
 *   Command, so one that is skipped or fails undoes or stops none of the others, and each that
 *   moves has one history entry with the action's operation id.
 * - **One answer for an unknown, a deleted and a merged-away organisation** (FR-024): the Command's
 *   one `404` path, answered `not_available` with the id from the request and nothing else. The
 *   caller is unscoped (D-260), so no organisation is hidden from it otherwise.
 * - **The bell is told once per person** after the last record (FR-030): none for the actor, none
 *   for an inactive or removed person, none at all while `admin_notifications` is off.
 */
export class SalesRepBulkService {
  constructor(private readonly deps: SalesRepBulkServiceDeps) {}

  async replace(actorAdminUserId: string, body: RecordSelectionReplaceRequest): Promise<ReassignmentResult> {
    if (!isActive(await this.deps.adminUsers.findById(body.toAdminUserId))) throw salesRepNotEligible();

    const operationId = randomUUID();
    const answers: ReassignmentRecordResult[] = [];
    const moved: Moved[] = [];
    for (const [index, id] of body.ids.entries()) {
      try {
        const answer = await this.deps.commandBus.run(
          makeReplaceSalesRepsCommand(
            { adminUsers: this.deps.adminUsers },
            { organizationId: id, toAdminUserId: body.toAdminUserId, replaceAdminUserIds: body.replaceAdminUserIds, operationId },
          ),
        );
        if (answer.outcome === 'skipped') {
          answers.push({ id, outcome: 'skipped', reason: answer.reason });
          continue;
        }
        answers.push({ id, outcome: answer.outcome });
        if (answer.outcome === 'moved') {
          moved.push({ recordType: ORGANIZATION_RECORD_TYPE, recordId: id, replacedAdminUserIds: answer.replacedAdminUserIds });
        }
      } catch (err) {
        if (err instanceof ModuleDisabledError) {
          // Nothing moved yet: the request ends as a single change would. Once an organisation has
          // moved and committed, failing the request would hide it: this one and every one after it
          // could not be changed, and the people concerned still hear about what moved.
          if (moved.length === 0) throw err;
          this.deps.log?.warn(
            { err, organizationId: id, operationId, notTried: body.ids.length - index },
            'organizations: a module was switched off during a bulk replacement of sales representatives; the rest was not changed',
          );
          for (const rest of body.ids.slice(index)) answers.push({ id: rest, outcome: 'skipped', reason: 'could_not_change' });
          break;
        }
        answers.push({ id, outcome: 'skipped', reason: this.#reasonFor(err, id, operationId) });
      }
    }

    await this.#tell(actorAdminUserId, body.toAdminUserId, moved);
    return reassignmentResult(operationId, answers);
  }

  /**
   * The present representatives of the ticked organisations that exist and are not archived, with
   * how many of them each represents, and how many have none (`contracts/admin-api.md` §1.3). An
   * unknown, a deleted or a merged-away id is in no count. A removed person is named as nobody.
   */
  async holders(ids: readonly string[]): Promise<RecordSelectionHolders> {
    const em = this.deps.emFactory();
    const visible = await em.execute<Array<{ id: string }>>(
      `select "id" from "organizations" where "id" in (?) and "deleted_at" is null`,
      [[...ids]],
    );
    if (visible.length === 0) return { holders: [], withoutHolder: 0 };
    const counts = await em.execute<Array<{ admin_user_id: string; count: number }>>(
      `select "admin_user_id", count(*)::int as "count" from "organization_sales_rep_assignments"
        where "organization_id" in (?) group by "admin_user_id"`,
      [visible.map((row) => row.id)],
    );
    const [held] = await em.execute<Array<{ count: number }>>(
      `select count(distinct "organization_id")::int as "count" from "organization_sales_rep_assignments" where "organization_id" in (?)`,
      [visible.map((row) => row.id)],
    );
    const people = counts.length > 0 ? await this.deps.adminUsers.findByIds(counts.map((row) => row.admin_user_id)) : [];
    const byId = new Map(people.map((person) => [person.id, person]));
    return {
      holders: counts.map((row) => {
        const person = byId.get(row.admin_user_id);
        return {
          adminUserId: row.admin_user_id,
          name: person && person.deletedAt === null ? nameOf(person) : '',
          active: isActive(person),
          count: row.count,
        };
      }),
      withoutHolder: visible.length - (held?.count ?? 0),
    };
  }

  /**
   * A refusal of the Command as a reason. Every refusal is decided before the Command writes, and a
   * throw rolls it back, so the organisation was not changed. Anything unexpected is logged in full
   * and reported as "could not be changed, try again".
   */
  #reasonFor(err: unknown, organizationId: string, operationId: string): HandoverReason {
    if (err instanceof HttpError) {
      if (err.statusCode === 404 && err.code === ERROR_CODES.NOT_FOUND) return 'not_available';
      if (err.code === ERROR_CODES.ORGANIZATION_PERSONAL) return 'personal_organization';
      if (err.code === ERROR_CODES.RECORD_MERGE_IN_PROGRESS) return 'temporarily_locked';
      // An organisation archived by a merge between the request and its write is not available.
      if (err.code === ERROR_CODES.ORGANIZATION_MERGED) return 'not_available';
    }
    this.deps.log?.warn({ err, organizationId, operationId }, 'organizations: an organisation of a bulk replacement could not be changed');
    return 'could_not_change';
  }

  /**
   * The bell entries of the action. The recipient now represents every organisation that moved, so
   * every one is theirs to see. **Nothing here fails the request**: the organisations have moved and
   * committed, so a failure — reading the people included — is logged in full and the answer goes out.
   */
  async #tell(actorAdminUserId: string, recipientAdminUserId: string, moved: readonly Moved[]): Promise<void> {
    if (moved.length === 0) return;
    try {
      await this.#tellUnguarded(actorAdminUserId, recipientAdminUserId, moved);
    } catch (err) {
      // `ModuleDisabledError` included: an owner switched off on the way is logged like any other
      // failure, because the organisations have committed and the answer must say so.
      this.deps.log?.warn(
        { err, moduleDisabled: err instanceof ModuleDisabledError, operationKind: ORGANIZATION_BULK_REPLACE_NOTIFICATION_KIND, moved: moved.length },
        'organizations: the bell entries of a bulk replacement of sales representatives were not written',
      );
    }
  }

  async #tellUnguarded(actorAdminUserId: string, recipientAdminUserId: string, moved: readonly Moved[]): Promise<void> {
    if (!this.deps.isPresent('admin_notifications')) return;
    const replacedIds = [...new Set(moved.flatMap((record) => record.replacedAdminUserIds))];
    const people = await this.deps.adminUsers.findByIds([recipientAdminUserId, ...replacedIds]);
    const byId = new Map(people.map((person) => [person.id, person]));
    const plan = planReassignmentDigest({
      actorAdminUserId,
      recipient: { adminUserId: recipientAdminUserId, active: isActive(byId.get(recipientAdminUserId)) },
      replaced: replacedIds.filter((id) => byId.has(id)).map((id) => ({ adminUserId: id, active: isActive(byId.get(id)) })),
      moved,
      visibleToRecipient: new Set(moved.map((record) => `${record.recordType}:${record.recordId}`)),
    });
    const recipient = byId.get(recipientAdminUserId);
    const recipientName = recipient ? nameOf(recipient) : '';
    const bell = this.deps.bell();
    for (const entry of plan) {
      const organizations = entry.counts.get(ORGANIZATION_RECORD_TYPE) ?? 0;
      const text = entry.role === 'recipient' ? recipientText(organizations) : replacedText(organizations, recipientName);
      try {
        await bell.record({
          audience: 'admin_user',
          targetAdminUserId: entry.adminUserId,
          kind: ORGANIZATION_BULK_REPLACE_NOTIFICATION_KIND,
          sourceModuleId: 'organizations',
          linkPath: entry.role === 'recipient' ? ORGANIZATION_BULK_REPLACE_LINK_PATH : null,
          ...text,
        });
      } catch (err) {
        if (err instanceof ModuleDisabledError) {
          this.deps.log?.warn({ err, operationKind: ORGANIZATION_BULK_REPLACE_NOTIFICATION_KIND }, 'organizations: admin_notifications was switched off during a bulk replacement; nobody else is told');
          return;
        }
        this.deps.log?.warn({ err, operationKind: ORGANIZATION_BULK_REPLACE_NOTIFICATION_KIND }, 'organizations: a bulk replacement bell entry was not written');
      }
    }
  }
}

const message = (key: string, params: Record<string, string | number>): AdminNotificationMessage => ({
  scope: 'organizations',
  key: `notifications.bulk_sales_reps_replaced.${key}`,
  params,
});

/** The recipient's entry: how many organisations they now represent. A figure after a label (R-13). */
export function recipientText(organizations: number) {
  return {
    title: 'You became a sales representative of organizations',
    titleMessage: message('recipient.title', {}),
    body: `Organizations: ${organizations}`,
    bodyMessage: message('recipient.body', { organizations }),
  };
}

/** The entry of a person replaced: how many, and who took over; never which. */
export function replacedText(organizations: number, recipient: string) {
  return {
    title: 'You were replaced as a sales representative',
    titleMessage: message('replaced.title', {}),
    body: `Organizations: ${organizations}, now represented by ${recipient}`,
    bodyMessage: message('replaced.body', { organizations, recipient }),
  };
}
