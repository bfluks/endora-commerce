import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordMergeRecord } from '@endora-commerce/contracts';
import type { Command } from '@endora-commerce/platform/commands';
import type { RecordMergeService } from '@endora-commerce/platform/kernel';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import {
  expectComposedOrganizationParticipant,
  insertOrganizationPair,
  mergeSql,
  seedRows,
} from '../../helpers/organization-merge-conformance.js';
import { withModuleOff } from '../../helpers/off-state.js';
import { TEST_ADMIN_ID } from '../../helpers/test-actors.js';
import { runWithTenantContext, type TenantContext } from '../../../src/tenancy/tenant-context.js';
import { makeMergeStartCommand } from '../../../../packages/modules/organizations/src/backend/commands/merge-start.command.js';

/**
 * `specs/226-department-tasks/` FR-007, `contracts/ports.md` §4 — the `tasks`
 * participant of an Organization merge over a real database: a Task's links to
 * the loser follow to the survivor, without doubles (union), through
 * `task.merge_reassign`, held to `expectMergeParticipant` with batches smaller
 * than the rows. While the merge runs a new link to the loser is refused (the
 * participation is `freeze: 'guarded'`), and with Tasks off the step waits and
 * is caught up when Tasks is back.
 */
describe('Organization merge — the tasks participant', () => {
  let h: BackendServerHandle;
  const admin: TenantContext = { mode: 'all', actor: { kind: 'admin', id: TEST_ADMIN_ID } };
  const cookies = { b2b_session: 'stub-admin-session' };
  const API = '/api/v1/admin/tasks';

  beforeAll(async () => {
    h = await setupBackendServer();
  });

  afterAll(async () => {
    await teardownBackendServer(h);
  });

  /** A Task written straight to its table, linked to `organizations`. */
  async function taskLinkedTo(title: string, organizations: readonly string[]): Promise<string> {
    const id = randomUUID();
    await seedRows(h, [
      [
        `insert into "tasks" ("id","number","title","status","created_by_admin_user_id","published_at","created_at","updated_at")
         values (?, ?, ?, 'todo', ?, now(), now(), now())`,
        [id, `TSK-M${randomUUID().slice(0, 8)}`, title, TEST_ADMIN_ID],
      ],
      ...organizations.map(
        (organization) =>
          [
            `insert into "task_record_links" ("task_id","record_kind","record_id","linked_by_admin_user_id") values (?, 'organization', ?, ?)`,
            [id, organization, TEST_ADMIN_ID],
          ] as const,
      ),
    ]);
    return id;
  }

  const linksOf = (organizations: readonly string[]) =>
    mergeSql<Array<{ task_id: string; record_id: string }>>(
      h,
      `select "task_id","record_id" from "task_record_links"
        where "record_kind" = 'organization' and "record_id" = any(?::uuid[]) order by "task_id","record_id"`,
      [`{${organizations.join(',')}}`],
    );

  it('moves the loser’s links to the survivor, one link where a Task had both (conformance)', async () => {
    const tasks: Record<string, string> = {};
    const outcome = await expectComposedOrganizationParticipant(h, {
      moduleId: 'tasks',
      key: 'organization-task-links',
      action: 'task.merge_reassign',
      batchSize: 2,
      seed: async ({ survivorId, loserId }) => {
        tasks.both = await taskLinkedTo('On both', [survivorId, loserId]);
        tasks.loser1 = await taskLinkedTo('On the loser', [loserId]);
        tasks.loser2 = await taskLinkedTo('On the loser too', [loserId]);
        tasks.survivor = await taskLinkedTo('On the survivor', [survivorId]);
      },
      snapshot: async ({ survivorId, loserId }) => linksOf([survivorId, loserId]),
      failOn: {
        table: 'task_record_links',
        on: 'DELETE',
        when: (loserId) => `OLD."record_kind" = 'organization' and OLD."record_id" = '${loserId}'`,
      },
    });
    // The loser's three links were consumed; the preview counted them.
    expect(outcome.moved).toBe(3);
    expect(await linksOf([outcome.survivorId, outcome.loserId])).toEqual(
      [tasks.both, tasks.loser1, tasks.loser2, tasks.survivor]
        .map((taskId) => ({ task_id: taskId!, record_id: outcome.survivorId }))
        .sort((a, b) => a.task_id.localeCompare(b.task_id)),
    );
    // The audit entries name the loser and the consumed links by id, never an Organization by name.
    const audit = await mergeSql<Array<{ state: { loserId: string; ids: string[] } }>>(
      h,
      `select "state_after" as "state" from "audit_log_entries" where "action" = 'task.merge_reassign' and "object_id" = ?`,
      [outcome.survivorId],
    );
    expect(audit.length).toBeGreaterThan(0);
    expect(audit.flatMap((row) => row.state.ids)).toHaveLength(3);
    const names = await mergeSql<Array<{ name: string }>>(h, `select "name" from "organizations" where "id" = any(?::uuid[])`, [
      `{${outcome.survivorId},${outcome.loserId}}`,
    ]);
    expect(names).toHaveLength(2);
    for (const { state } of audit) {
      expect(state.loserId).toBe(outcome.loserId);
      for (const { name } of names) expect(JSON.stringify(state)).not.toContain(name);
    }
    await mergeSql(h, `delete from "tasks" where "id" = any(?::uuid[])`, [`{${Object.values(tasks).join(',')}}`]);
  });

  describe('while a merge runs, and with Tasks off', () => {
    const cradle = () =>
      h.container.cradle as unknown as {
        commandBus: { run<T>(command: Command<T>): Promise<T> };
        recordMergeService: RecordMergeService;
      };
    let pair: { survivorId: string; loserId: string };
    let merge: RecordMergeRecord;
    let onLoser: string;

    beforeAll(async () => {
      pair = await insertOrganizationPair(h);
      onLoser = await taskLinkedTo('Linked before the merge', [pair.loserId]);
      // Recorded the way the start route does after its preview: the loser is frozen from here.
      merge = await runWithTenantContext(admin, () =>
        cradle().commandBus.run(
          makeMergeStartCommand(
            { recordMerge: () => cradle().recordMergeService },
            {
              mergeId: randomUUID(),
              survivorId: pair.survivorId,
              loserId: pair.loserId,
              fieldChoices: {},
              customFieldChoices: {},
              source: null,
              participantCounts: {},
            },
          ),
        ),
      );
      await cradle().recordMergeService.announce(merge.id);
    });

    it('refuses a new link to the loser, on a Task and on a new one, and writes nothing; the survivor still links', async () => {
      const created = await h.app.inject({ method: 'POST', url: API, cookies, payload: { title: 'Linked during the merge' } });
      expect(created.statusCode, created.body).toBe(201);
      const taskId = (created.json() as { data: { id: string } }).data.id;

      const linked = await h.app.inject({
        method: 'POST',
        url: `${API}/${taskId}/links`,
        cookies,
        payload: { kind: 'organization', id: pair.loserId },
      });
      expect(linked.statusCode, linked.body).toBe(409);
      expect((linked.json() as { error: { code: string } }).error.code).toBe('RECORD_MERGE_IN_PROGRESS');

      const title = `Never made ${randomUUID()}`;
      const refused = await h.app.inject({
        method: 'POST',
        url: API,
        cookies,
        payload: { title, links: [{ kind: 'organization', id: pair.loserId }] },
      });
      expect(refused.statusCode, refused.body).toBe(409);
      expect((refused.json() as { error: { code: string } }).error.code).toBe('RECORD_MERGE_IN_PROGRESS');
      expect(await mergeSql(h, `select 1 from "tasks" where "title" = ?`, [title])).toEqual([]);

      const toSurvivor = await h.app.inject({
        method: 'POST',
        url: `${API}/${taskId}/links`,
        cookies,
        payload: { kind: 'organization', id: pair.survivorId },
      });
      expect(toSurvivor.statusCode, toSurvivor.body).toBe(201);
      expect(await linksOf([pair.loserId])).toEqual([{ task_id: onLoser, record_id: pair.loserId }]);
      await mergeSql(h, `delete from "tasks" where "id" = ?`, [taskId]);
    });

    it('defers the step while Tasks is off, leaving the links, and moves them once Tasks is back', async () => {
      await withModuleOff('tasks', 'deactivated', async () => {
        await h.recordMergeRuntime.run(merge.id);
        const record = await cradle().recordMergeService.get(merge.id);
        expect(record?.steps.find((step) => step.moduleId === 'tasks' && step.key === 'organization-task-links')).toMatchObject({
          state: 'deferred',
          deferredReason: 'module_off',
        });
        expect(await linksOf([pair.survivorId, pair.loserId])).toEqual([{ task_id: onLoser, record_id: pair.loserId }]);
      });
      // Back on: the merge is picked up for catch-up and its step runs, as the worker does.
      expect(await h.recordMergeRuntime.catchUp()).toContain(merge.id);
      await h.recordMergeRuntime.run(merge.id);
      const record = await cradle().recordMergeService.get(merge.id);
      expect(record?.steps.find((step) => step.moduleId === 'tasks' && step.key === 'organization-task-links')).toMatchObject({
        state: 'done',
      });
      expect(await linksOf([pair.survivorId, pair.loserId])).toEqual([{ task_id: onLoser, record_id: pair.survivorId }]);
      await mergeSql(h, `delete from "tasks" where "id" = ?`, [onLoser]);
    });
  });
});
