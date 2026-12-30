import type { EntityManager } from '@mikro-orm/postgresql';
import {
  ERROR_CODES,
  TASKS_EVENTS,
  type HandoverJournal,
  type HandoverMoveResult,
  type TaskAssigneesChangedEvent,
} from '@endora-commerce/contracts';
import type { Command } from '@endora-commerce/platform/commands';
import { HttpError } from '@endora-commerce/platform/http';
import { TaskAssignee } from '../entities/task-assignee.entity.js';
import { envelope, lockedTask } from './task-commands.js';

/**
 * `specs/228-bulk-owner-reassignment/` (research R-11) — `tasks.task.assignees_change` as a change
 * of the responsible person: replace the people named with the recipient on one Task and leave
 * every other assignee as they are. The selection action on Tasks runs it now; a hand-over will.
 *
 * Same action, same event and the same audit state as a change by hand
 * (`changeTaskAssigneesCommand`), so history labels, `tasks.task.assignees_changed.v1` — on which
 * other modules' rules hang, an open group offer of `specs/226-department-tasks/` among them — and
 * the audit coverage key on one name (FR-010). It differs where a change by hand cannot tell:
 *
 *  - who holds the Task is decided **under the Task's lock**: a Task none of the people named holds
 *    any longer is `no_longer_held` and nothing is written, so a change made after the confirmation
 *    is not overwritten (FR-019); one the recipient already holds is `unchanged` (FR-006);
 *  - a Task held by nobody gets the recipient (FR-005);
 *  - only the recipient is checked, never the assignees who stay, so an inactive one does not
 *    block the change (FR-009). Whether the recipient may be assigned at all is the caller's
 *    question, asked once; whether they see the Task's record is this Task's, asked under the lock
 *    through `recipientSeesContext` and answered as `recipient_no_record_access`;
 *  - a private Task, or a draft, of somebody else is `private_or_draft`, and so is a private Task
 *    the recipient is not the creator of: a private Task is assigned to nobody else (FR-038 of 165);
 *  - the after-state carries the action's `operationId`, and a move calls the caller's journal on
 *    this Command's transaction (research R-6).
 *
 * The bell is not this Command's: a change by hand rings it from `TaskService`, after the commit,
 * so a caller that does not — the selection action, which tells each person once — stays silent.
 * A draft is audited and published as no event, as by hand.
 */

export interface ReassignTaskInput {
  readonly taskId: string;
  readonly toAdminUserId: string;
  /** The people to be replaced; empty means only a Task held by nobody gets the recipient. */
  readonly replaceAdminUserIds: readonly string[];
  readonly operationId: string;
  /** Whether the recipient may see the record the Task belongs to; asked only when they are added. */
  readonly recipientSeesContext: (context: { contextType: string; contextId: string }) => Promise<boolean>;
  readonly journal?: HandoverJournal<EntityManager> | undefined;
}

/** The Task's answer; on a move, who was replaced and whether it is a draft. */
export type TaskReassignment = HandoverMoveResult & {
  readonly replacedAdminUserIds?: readonly string[];
  readonly draft?: boolean;
};

const nothingWritten = (result: TaskReassignment) => ({ result, skipAudit: true as const });

export function reassignTaskCommand(input: ReassignTaskInput): Command<TaskReassignment> {
  let changed: { added: string[]; removed: string[] } | null = null;
  return {
    action: 'tasks.task.assignees_change',
    objectType: 'task',
    objectId: input.taskId,
    run: async ({ em, actor }) => {
      const actorAdminUserId = actor.actorAdminUserId;
      // A write that names its author never falls back to the system.
      if (!actorAdminUserId) throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'Replacing assignees needs an administrator.');
      const scoped = em as EntityManager;
      const task = await lockedTask(scoped, input.taskId);
      const creator = task.createdByAdminUserId;
      if ((task.isDraft || task.isPrivate) && creator !== actorAdminUserId) {
        return nothingWritten({ outcome: 'skipped', reason: 'private_or_draft' });
      }

      const rows = await scoped.find(TaskAssignee, { taskId: task.id }, { orderBy: { assignedAt: 'asc', adminUserId: 'asc' } });
      const current = rows.map((row) => row.adminUserId);
      const removed = current.filter((who) => input.replaceAdminUserIds.includes(who));
      const holdsAlready = current.includes(input.toAdminUserId);
      if (current.length > 0 && removed.length === 0) {
        return nothingWritten(holdsAlready ? { outcome: 'unchanged' } : { outcome: 'skipped', reason: 'no_longer_held' });
      }
      const added = holdsAlready ? [] : [input.toAdminUserId];
      const next = [...current.filter((who) => !removed.includes(who)), ...added];
      if (task.isPrivate && next.some((who) => who !== creator)) {
        return nothingWritten({ outcome: 'skipped', reason: 'private_or_draft' });
      }
      if (added.length > 0 && task.contextType && task.contextId) {
        const sees = await input.recipientSeesContext({ contextType: task.contextType, contextId: task.contextId });
        if (!sees) return nothingWritten({ outcome: 'skipped', reason: 'recipient_no_record_access' });
      }

      if (removed.length > 0) await scoped.nativeDelete(TaskAssignee, { taskId: task.id, adminUserId: { $in: removed } });
      for (const adminUserId of added) {
        scoped.create(TaskAssignee, { taskId: task.id, adminUserId, assignedAt: new Date(), assignedByAdminUserId: actorAdminUserId });
      }
      await scoped.flush();
      await input.journal?.(scoped, { recordId: task.id, restore: { holders: current, recipientAdded: added.length > 0 } });
      if (!task.isDraft) changed = { added, removed };
      return {
        result: { outcome: 'moved', replacedAdminUserIds: removed, draft: task.isDraft },
        before: { assigneeIds: current },
        after: { assigneeIds: next, operationId: input.operationId },
      };
    },
    event: () => {
      if (!changed) return undefined;
      const payload: TaskAssigneesChangedEvent = { ...envelope(), taskId: input.taskId, ...changed };
      return { eventName: TASKS_EVENTS.ASSIGNEES_CHANGED, payload };
    },
  };
}
