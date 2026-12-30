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
  type PermissionReadPort,
  type ReassignmentRecordResult,
  type ReassignmentResult,
  type RecordHolders,
  type RecordSelectionHoldersRequest,
  type RecordSelectionReplaceRequest,
  type TranslationLanguage,
} from '@endora-commerce/contracts';
import type { CommandBus } from '@endora-commerce/platform/commands';
import { HttpError } from '@endora-commerce/platform/http';
import { ModuleDisabledError } from '@endora-commerce/platform/kernel';
import { givenName, personNamer } from './person-name.js';
import { isSomeoneElsesDraft, isSomeoneElsesPrivate, requireActingAdmin, type TaskAccess } from './task-access.js';
import { assertMayBeAssigned } from './task-checks.js';
import type { TaskContextRegistry } from './task-context-registry.js';
import { reassignTaskCommand } from './task-reassign-command.js';

/** The record type Tasks are counted under in every result and bell entry (`RECORD_HANDOVER_BUILTIN_ORDER`). */
export const TASK_RECORD_TYPE = 'task';
/** The bell's kind for both entries of a selection action on Tasks. */
export const TASK_BULK_ASSIGN_NOTIFICATION_KIND = 'tasks.bulk_assigned';
/** Where the recipient finds the Tasks that came: *My Tasks* (research R-13). */
export const TASK_BULK_ASSIGN_LINK_PATH = '/tasks/mine';

type Moved = { recordType: string; recordId: string; replacedAdminUserIds: readonly string[] };

export interface TaskBulkServiceDeps {
  readonly emFactory: () => EntityManager;
  readonly commandBus: Pick<CommandBus, 'run'>;
  readonly access: Pick<TaskAccess, 'findVisible' | 'visibleIds'>;
  readonly contexts: Pick<TaskContextRegistry, 'presentFor'>;
  /** `admin_users`' read port — lazy, resolved per call. */
  readonly adminUsers: AdminUserReadPort;
  /** `admin_roles`' permission read port — lazy: whether the recipient may read Tasks at all. */
  readonly permissions: PermissionReadPort;
  /** `degrades-without`: resolved only after `isPresent('admin_notifications')` answered yes. */
  readonly bell: Pick<AdminNotificationRecordPort<EntityManager>, 'record'>;
  readonly isPresent: (moduleId: string) => boolean;
  /** A sentence of this module's bundle in a language — the label of somebody without a name. */
  readonly translate: (key: string, language: TranslationLanguage) => Promise<string>;
  readonly log?: { warn: (context: Record<string, unknown>, message: string) => void } | undefined;
}

/**
 * `specs/228-bulk-owner-reassignment/` (US4, US5; research R-11, R-13, R-17) — the selection action
 * on Tasks: `POST /api/v1/admin/tasks/bulk/assignees/replace`, and the question it starts from,
 * `POST …/holders`.
 *
 * Shaped as the quotes' bulk assignment: **per record, not all-or-nothing**. Each Task is its own
 * `tasks.task.assignees_change` Command (`task-reassign-command.ts`), so one that is skipped or
 * fails undoes or stops none of the others (FR-019), and each that moves has exactly one history
 * entry, carrying the action's operation id (FR-029).
 *
 * - **The recipient is judged first, once**: inactive, removed, unknown or without `tasks:read` is
 *   `422 TASK_ASSIGNEE_INVALID` for the whole request, the single assignment's own refusal, before
 *   anything is read or written. Whether they see a Task's record is the Task's own answer.
 * - **One answer for hidden, deleted and unknown ids** (FR-024, threat model T-4): `findVisible` is
 *   the one read, and a Task deleted between it and the lock answers the Command's `404` — both
 *   `not_available`, with the id from the request and nothing else. A private Task of somebody
 *   else the actor does see is `private_or_draft`; somebody else's draft is seen by nobody else.
 * - **The bell is told once per person**, after the last Task (FR-030, SC-003); never once per Task.
 */
export class TaskBulkService {
  constructor(private readonly deps: TaskBulkServiceDeps) {}

  async replace(body: RecordSelectionReplaceRequest): Promise<ReassignmentResult> {
    const actorAdminUserId = requireActingAdmin('Replacing assignees needs an administrator.');
    await assertMayBeAssigned(this.deps.adminUsers, this.deps.permissions, [body.toAdminUserId]);

    const operationId = randomUUID();
    const answers: ReassignmentRecordResult[] = [];
    const moved: Moved[] = [];
    for (const [index, taskId] of body.ids.entries()) {
      try {
        const answer = await this.#replaceOne(taskId, body, operationId);
        if (answer.outcome === 'skipped') {
          answers.push({ id: taskId, outcome: 'skipped', reason: answer.reason });
          continue;
        }
        answers.push({ id: taskId, outcome: answer.outcome });
        // A draft is its creator's alone: it moves, and nobody is told, as by hand (FR-010).
        if (answer.outcome === 'moved' && !answer.draft) {
          moved.push({ recordType: TASK_RECORD_TYPE, recordId: taskId, replacedAdminUserIds: answer.replacedAdminUserIds ?? [] });
        }
      } catch (err) {
        if (err instanceof ModuleDisabledError) {
          // Nothing moved yet: the request ends as a single change would. Once a Task has moved and
          // committed, failing the request would hide it: this Task and every one after it could
          // not be changed, and the people concerned hear about the Tasks that moved.
          if (answers.every((answer) => answer.outcome !== 'moved')) throw err;
          this.deps.log?.warn(
            { err, taskId, operationId, notTried: body.ids.length - index },
            'tasks: a module was switched off during a bulk replacement of assignees; the rest of it was not changed',
          );
          for (const rest of body.ids.slice(index)) answers.push({ id: rest, outcome: 'skipped', reason: 'could_not_change' });
          break;
        }
        answers.push({ id: taskId, outcome: 'skipped', reason: this.#reasonFor(err, taskId) });
      }
    }

    await this.#tell(actorAdminUserId, body.toAdminUserId, moved);
    return reassignmentResult(operationId, answers);
  }

  async #replaceOne(taskId: string, body: RecordSelectionReplaceRequest, operationId: string) {
    const row = await this.deps.access.findVisible(taskId);
    if (!row) return { outcome: 'skipped', reason: 'not_available' } as const;
    if (isSomeoneElsesPrivate(row) || isSomeoneElsesDraft(row)) return { outcome: 'skipped', reason: 'private_or_draft' } as const;
    return this.deps.commandBus.run(
      reassignTaskCommand({
        taskId: row.id,
        toAdminUserId: body.toAdminUserId,
        replaceAdminUserIds: body.replaceAdminUserIds,
        operationId,
        recipientSeesContext: (context) => this.#recipientSees(body.toAdminUserId, context),
      }),
    );
  }

  /** The context owner's `canSeeAs` for the recipient; an owner that is not present vouches for nobody. */
  async #recipientSees(adminUserId: string, context: { contextType: string; contextId: string }): Promise<boolean> {
    const descriptor = this.deps.contexts.presentFor(context.contextType);
    return Boolean(descriptor) && (await descriptor!.canSeeAs(adminUserId, context.contextId));
  }

  /**
   * A refusal of the Command as a reason. `404 TASK_NOT_FOUND` is a Task deleted after it was read:
   * the one path of a hidden, a deleted and an unknown Task. A switched-off module never reaches
   * here (see the loop). Anything else is logged in full and reported as "could not be changed,
   * try again"; the Task was not written, because the Command rolls back on a throw.
   */
  #reasonFor(err: unknown, taskId: string): HandoverReason {
    if (err instanceof HttpError && err.statusCode === 404 && err.code === ERROR_CODES.TASK_NOT_FOUND) return 'not_available';
    this.deps.log?.warn({ err, taskId }, 'tasks: a Task of a bulk replacement of assignees could not be changed');
    return 'could_not_change';
  }

  /**
   * The present holders of the Tasks the actor can see, with counts (`contracts/admin-api.md` §1.3).
   * The assignees are read only for the ids `visibleIds` handed out, so nobody is named for a Task
   * the actor may not see, and an id that was dropped is not mentioned.
   */
  async holders(body: RecordSelectionHoldersRequest, language: TranslationLanguage): Promise<RecordHolders> {
    const visible = [...(await this.deps.access.visibleIds(body.ids))];
    if (visible.length === 0) return { holders: [], withoutHolder: 0 };
    const rows = (await this.deps.emFactory().execute(
      `select a."admin_user_id", count(*)::int as "count" from "task_assignees" a
        where a."task_id" = any(?::uuid[]) group by a."admin_user_id"`,
      [`{${visible.join(',')}}`],
    )) as Array<{ admin_user_id: string; count: number | string }>;
    const [held] = (await this.deps.emFactory().execute(
      `select count(distinct a."task_id")::int as "count" from "task_assignees" a where a."task_id" = any(?::uuid[])`,
      [`{${visible.join(',')}}`],
    )) as Array<{ count: number | string }>;
    const people = rows.length > 0 ? await this.deps.adminUsers.findByIds(rows.map((row) => row.admin_user_id)) : [];
    const byId = new Map(people.map((person) => [person.id, person]));
    const nameOf = await personNamer(
      rows.map((row) => byId.get(row.admin_user_id) ?? { firstName: '', lastName: '' }),
      language,
      this.deps.translate,
    );
    const holders = rows
      .map((row) => {
        const person = byId.get(row.admin_user_id);
        return {
          adminUserId: row.admin_user_id,
          name: nameOf(person ?? { firstName: '', lastName: '' }),
          active: isActive(person),
          count: Number(row.count),
        };
      })
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.adminUserId.localeCompare(b.adminUserId));
    return { holders, withoutHolder: visible.length - Number(held?.count ?? 0) };
  }

  /**
   * The bell entries of the action. The recipient's count is every Task that moved, drafts aside:
   * each was given to them only after they were found to hold `tasks:read` and, for a Task of a
   * record, to see that record, under the Task's lock. Nothing here names a Task. **Nothing here
   * fails the request**: the Tasks have moved and committed, so a failure — reading the people
   * included — is logged in full and the answer still goes out.
   */
  async #tell(actorAdminUserId: string, recipientAdminUserId: string, moved: readonly Moved[]): Promise<void> {
    if (moved.length === 0) return;
    try {
      await this.#tellUnguarded(actorAdminUserId, recipientAdminUserId, moved);
    } catch (err) {
      // Decided here, `ModuleDisabledError` included: an owner switched off on the way (the people,
      // the bell) is logged like any other failure and does not fail the request either.
      this.deps.log?.warn(
        { err, moduleDisabled: err instanceof ModuleDisabledError, operationKind: TASK_BULK_ASSIGN_NOTIFICATION_KIND, moved: moved.length },
        'tasks: the bell entries of a bulk replacement of assignees were not written',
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
    const recipientName = recipient && givenName(recipient) !== '' ? givenName(recipient) : await this.deps.translate('person.unnamed', 'en');
    for (const entry of plan) {
      const tasks = entry.counts.get(TASK_RECORD_TYPE) ?? 0;
      const text = entry.role === 'recipient' ? recipientText(tasks) : replacedText(tasks, recipientName);
      try {
        await this.deps.bell.record({
          audience: 'admin_user',
          targetAdminUserId: entry.adminUserId,
          kind: TASK_BULK_ASSIGN_NOTIFICATION_KIND,
          sourceModuleId: 'tasks',
          linkPath: entry.role === 'recipient' ? TASK_BULK_ASSIGN_LINK_PATH : null,
          ...text,
        });
      } catch (err) {
        if (err instanceof ModuleDisabledError) return;
        this.deps.log?.warn({ err, operationKind: TASK_BULK_ASSIGN_NOTIFICATION_KIND }, 'tasks: a bulk replacement bell entry was not written');
      }
    }
  }
}

function isActive(person: AdminUserRecord | undefined): boolean {
  return Boolean(person) && person!.status === 'active' && person!.deletedAt === null;
}

const message = (key: string, params: Record<string, string | number>): AdminNotificationMessage => ({
  scope: 'tasks',
  key: `notifications.bulk_assigned.${key}`,
  params,
});

/** The recipient's entry: how many Tasks came. Each count is a figure after a label (R-13). */
export function recipientText(tasks: number) {
  return {
    title: 'Tasks were assigned to you',
    titleMessage: message('recipient.title', {}),
    body: `Tasks: ${tasks}`,
    bodyMessage: message('recipient.body', { tasks }),
  };
}

/** The entry of a person replaced: how many went, and to whom; never which. */
export function replacedText(tasks: number, recipient: string) {
  return {
    title: 'Your tasks were reassigned',
    titleMessage: message('replaced.title', {}),
    body: `Tasks: ${tasks}, now assigned to ${recipient}`,
    bodyMessage: message('replaced.body', { tasks, recipient }),
  };
}
