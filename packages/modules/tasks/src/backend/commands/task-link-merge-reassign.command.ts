import type { EntityManager } from '@mikro-orm/postgresql';
import type { MergeStepInput } from '@endora-commerce/contracts';
import type { Command } from '@endora-commerce/platform/commands';

/**
 * The link kind that holds an Organization — the one value of
 * `task_record_links.record_kind` this module's Organization merge reads, as
 * the manifest's polymorphic declaration says.
 */
export const ORGANIZATION_LINK_KIND = 'organization';

/**
 * How many links still name the loser — what the step will move
 * (`TaskRecordLink.recordId` in the merge preview).
 */
export async function taskLinkOrganizationMergeCounts(em: EntityManager, loserId: string): Promise<Record<string, number>> {
  const [row] = await em.execute<Array<{ links: number }>>(
    `select count(*)::int as "links" from "task_record_links" where "record_kind" = ? and "record_id" = ?`,
    [ORGANIZATION_LINK_KIND, loserId],
  );
  return { 'TaskRecordLink.recordId': Number(row?.links ?? 0) };
}

export interface TaskLinkMergeReassignResult {
  readonly moved: number;
  readonly ids: readonly string[];
}

/**
 * `task.merge_reassign` (`specs/226-department-tasks/` FR-007,
 * `contracts/ports.md` §4) — one batch of the `tasks` participant of an
 * Organization merge, as one Command of this module. For each link to the
 * loser, at most `batchSize`, in id order and locked:
 *
 *  1. the survivor's link of the same Task is inserted unless it exists
 *     (union: `on conflict do nothing` on the unique key), so a Task linked to
 *     both ends keeps one link;
 *  2. the loser's link is deleted.
 *
 * Step 2 consumes the loser's state, so a re-run finds only what is left and
 * changes nothing twice. The link keeps who made it. The insert is the merge's
 * own write: no freeze check, since the merge is its scope. Irreversible, no
 * event, no notification. Audit: `objectType` = `organization`, `objectId` =
 * the survivor, `stateAfter = { mergeId, loserId, moved, ids }` — the ids of
 * the loser's links consumed, never a name.
 */
export function makeTaskLinkMergeReassignCommand(input: MergeStepInput): Command<TaskLinkMergeReassignResult> {
  return {
    action: 'task.merge_reassign',
    objectType: 'organization',
    objectId: input.survivorId,
    run: async ({ em }) => {
      const tx = em as EntityManager;
      const links = await tx.execute<Array<{ id: string; task_id: string; linked_by_admin_user_id: string; created_at: Date }>>(
        `select "id", "task_id", "linked_by_admin_user_id", "created_at" from "task_record_links"
          where "record_kind" = ? and "record_id" = ? order by "id" limit ? for update`,
        [ORGANIZATION_LINK_KIND, input.loserId, Math.max(1, input.batchSize)],
      );
      const ids: string[] = [];
      for (const link of links) {
        await tx.execute(
          `insert into "task_record_links" ("task_id", "record_kind", "record_id", "linked_by_admin_user_id", "created_at")
             values (?, ?, ?, ?, ?) on conflict do nothing`,
          [link.task_id, ORGANIZATION_LINK_KIND, input.survivorId, link.linked_by_admin_user_id, link.created_at],
        );
        await tx.execute(`delete from "task_record_links" where "id" = ?`, [link.id]);
        ids.push(link.id);
      }
      const result = { moved: ids.length, ids };
      if (ids.length === 0) return { result, skipAudit: true };
      return { result, before: null, after: { mergeId: input.mergeId, loserId: input.loserId, moved: ids.length, ids } };
    },
  };
}
