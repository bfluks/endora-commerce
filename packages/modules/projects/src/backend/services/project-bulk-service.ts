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
import { HttpError } from '@endora-commerce/platform/http';
import { ModuleDisabledError } from '@endora-commerce/platform/kernel';
import { actingAdminUserId, uuidArray, type ProjectAccess } from './project-access.js';
import type { ProjectService } from './project-service.js';

/** The record type projects are counted under in every result and bell entry (`RECORD_HANDOVER_BUILTIN_ORDER`). */
export const PROJECT_RECORD_TYPE = 'project';
/** The bell's kind for both entries of a replacement on projects. */
export const PROJECT_BULK_REPLACE_NOTIFICATION_KIND = 'projects.bulk_members_replaced';
/** Where the recipient finds the projects that came: their own (research R-13). */
export const PROJECT_BULK_REPLACE_LINK_PATH = '/projects?memberId=me';

export interface ProjectBulkServiceDeps {
  readonly emFactory: () => EntityManager;
  readonly projects: Pick<ProjectService, 'replaceMembers'>;
  readonly access: Pick<ProjectAccess, 'visibleIds'>;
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

/** The acting administrator; a request without one is refused, never served as the system. */
function actor(): string {
  const adminUserId = actingAdminUserId();
  if (adminUserId === null) throw new Error('projects: a bulk change of members needs an administrator behind it.');
  return adminUserId;
}

/**
 * `specs/228-bulk-owner-reassignment/` (US4, US5; FR-002 to FR-009, FR-019, FR-024, FR-030;
 * research R-11, R-13, R-17) — the selection action on projects: replace the ticked Members of each
 * ticked Project with one person, and the present Members of a selection for its dialog.
 *
 * - **The recipient is judged first, once**, and only for being an active administrator: inactive,
 *   removed or unknown is `422 PROJECT_MEMBER_INVALID` for the whole request, before anything is
 *   written. Whether they can open a Project is that Project's own answer (Q-12).
 * - **Per record, not all-or-nothing**: each Project is its own `projects.project.member_set`
 *   Command, so one that is skipped or fails undoes or stops none of the others (FR-019), and each
 *   that moves has one history entry with the action's operation id (FR-029).
 * - **One answer for hidden, deleted and unknown ids** (FR-024, threat model T-4): the Command's one
 *   `404 PROJECT_NOT_FOUND` path, answered `not_available` with the id from the request and nothing
 *   else. A Project the actor no longer sees once it moved is still counted (FR-027).
 * - **The bell is told once per person** after the last record (FR-030, SC-003): none for the actor,
 *   none for an inactive or removed person, none at all while `admin_notifications` is off.
 */
export class ProjectBulkService {
  constructor(private readonly deps: ProjectBulkServiceDeps) {}

  async replace(body: RecordSelectionReplaceRequest): Promise<ReassignmentResult> {
    const actorAdminUserId = actor();
    if (!isActive(await this.deps.adminUsers.findById(body.toAdminUserId))) {
      throw new HttpError(422, ERROR_CODES.PROJECT_MEMBER_INVALID, 'A member must be an active administrator.');
    }

    const operationId = randomUUID();
    const answers: ReassignmentRecordResult[] = [];
    const moved: Moved[] = [];
    for (const [index, id] of body.ids.entries()) {
      try {
        const answer = await this.deps.projects.replaceMembers(id, {
          replaceAdminUserIds: body.replaceAdminUserIds,
          toAdminUserId: body.toAdminUserId,
          operationId,
        });
        if (answer.outcome === 'skipped') {
          answers.push({ id, outcome: 'skipped', reason: answer.reason });
          continue;
        }
        answers.push({ id, outcome: answer.outcome });
        if (answer.outcome === 'moved') {
          moved.push({ recordType: PROJECT_RECORD_TYPE, recordId: id, replacedAdminUserIds: answer.replacedAdminUserIds });
        }
      } catch (err) {
        if (err instanceof ModuleDisabledError) {
          // Nothing moved yet: the request ends as a single change would. Once a Project has moved
          // and committed, failing the request would hide it: this one and every one after it could
          // not be changed, and the people concerned still hear about what moved.
          if (moved.length === 0) throw err;
          this.deps.log?.warn(
            { err, projectId: id, operationId, notTried: body.ids.length - index },
            'projects: a module was switched off during a bulk replacement of members; the rest was not changed',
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
   * The present Members of the ticked Projects the actor sees, with how many of them each is on,
   * and how many have none (`contracts/admin-api.md` §1.3). A hidden, deleted or unknown id is in no
   * count and is not mentioned. A removed person is named as nobody.
   */
  async holders(ids: readonly string[]): Promise<RecordSelectionHolders> {
    actor();
    const visible = [...(await this.deps.access.visibleIds(ids))];
    if (visible.length === 0) return { holders: [], withoutHolder: 0 };
    const rows = (await this.deps.emFactory().execute(
      `select pm."admin_user_id", count(*)::int as "count" from "project_members" pm
        where pm."project_id" = any(?::uuid[]) group by pm."admin_user_id" order by pm."admin_user_id"`,
      [uuidArray(visible)],
    )) as Array<{ admin_user_id: string; count: number }>;
    const [held] = (await this.deps.emFactory().execute(
      `select count(distinct pm."project_id")::int as "count" from "project_members" pm where pm."project_id" = any(?::uuid[])`,
      [uuidArray(visible)],
    )) as Array<{ count: number }>;
    const people = rows.length > 0 ? await this.deps.adminUsers.findByIds(rows.map((row) => row.admin_user_id)) : [];
    const byId = new Map(people.map((person) => [person.id, person]));
    return {
      holders: rows.map((row) => {
        const person = byId.get(row.admin_user_id);
        return {
          adminUserId: row.admin_user_id,
          name: person && person.deletedAt === null ? nameOf(person) : '',
          active: isActive(person),
          count: Number(row.count),
        };
      }),
      withoutHolder: visible.length - Number(held?.count ?? 0),
    };
  }

  /**
   * A refusal of the Command as a reason. Every refusal is decided before the Command writes, and a
   * throw rolls it back, so the Project was not changed. Anything unexpected is logged in full and
   * reported as "could not be changed, try again".
   */
  #reasonFor(err: unknown, projectId: string, operationId: string): HandoverReason {
    if (err instanceof HttpError) {
      if (err.statusCode === 404 && err.code === ERROR_CODES.PROJECT_NOT_FOUND) return 'not_available';
      // Merged into another Project: it is no longer a Project of its own to change.
      if (err.code === ERROR_CODES.PROJECT_MERGED) return 'not_available';
      if (err.code === ERROR_CODES.RECORD_MERGE_IN_PROGRESS) return 'temporarily_locked';
      // Deleted, or changed, between the read and the lock.
      if (err.code === ERROR_CODES.PROJECT_CHANGED) return 'no_longer_held';
    }
    this.deps.log?.warn({ err, projectId, operationId }, 'projects: a project of a bulk replacement of members could not be changed');
    return 'could_not_change';
  }

  /**
   * The bell entries of the action. The recipient is a Member of every Project that moved, and was
   * asked under its lock whether they can open it, so every one is theirs to see. **Nothing here
   * fails the request**: the Projects have moved and committed, so a failure — reading the people
   * included — is logged in full and the answer goes out.
   */
  async #tell(actorAdminUserId: string, recipientAdminUserId: string, moved: readonly Moved[]): Promise<void> {
    if (moved.length === 0) return;
    try {
      await this.#tellUnguarded(actorAdminUserId, recipientAdminUserId, moved);
    } catch (err) {
      // `ModuleDisabledError` included: an owner switched off on the way is logged like any other
      // failure, because the Projects have committed and the answer must say so.
      this.deps.log?.warn(
        { err, moduleDisabled: err instanceof ModuleDisabledError, operationKind: PROJECT_BULK_REPLACE_NOTIFICATION_KIND, moved: moved.length },
        'projects: the bell entries of a bulk replacement of members were not written',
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
      const projects = entry.counts.get(PROJECT_RECORD_TYPE) ?? 0;
      const text = entry.role === 'recipient' ? recipientText(projects) : replacedText(projects, recipientName);
      try {
        await bell.record({
          audience: 'admin_user',
          targetAdminUserId: entry.adminUserId,
          kind: PROJECT_BULK_REPLACE_NOTIFICATION_KIND,
          sourceModuleId: 'projects',
          linkPath: entry.role === 'recipient' ? PROJECT_BULK_REPLACE_LINK_PATH : null,
          ...text,
        });
      } catch (err) {
        if (err instanceof ModuleDisabledError) {
          this.deps.log?.warn(
            { err, operationKind: PROJECT_BULK_REPLACE_NOTIFICATION_KIND },
            'projects: admin_notifications was switched off during a bulk replacement of members; nobody else is told',
          );
          return;
        }
        this.deps.log?.warn({ err, operationKind: PROJECT_BULK_REPLACE_NOTIFICATION_KIND }, 'projects: a bulk replacement bell entry was not written');
      }
    }
  }
}

const message = (key: string, params: Record<string, string | number>): AdminNotificationMessage => ({
  scope: 'projects',
  key: `notifications.bulk_members_replaced.${key}`,
  params,
});

/** The recipient's entry: how many projects they joined. A figure after a label (R-13). */
export function recipientText(projects: number) {
  return {
    title: 'You were added to projects',
    titleMessage: message('recipient.title', {}),
    body: `Projects: ${projects}`,
    bodyMessage: message('recipient.body', { projects }),
  };
}

/** The entry of a person replaced: how many, and who took over; never which. */
export function replacedText(projects: number, recipient: string) {
  return {
    title: 'You were replaced as a project member',
    titleMessage: message('replaced.title', {}),
    body: `Projects: ${projects}, now with ${recipient}`,
    bodyMessage: message('replaced.body', { projects, recipient }),
  };
}
