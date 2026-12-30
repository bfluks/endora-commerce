import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES, TASK_LINKS_MAX, TaskDetailResponseSchema } from '@endora-commerce/contracts';
import type { Command } from '@endora-commerce/platform/commands';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { insertCompanyOrganization, insertOrganizationPair, mergeSql } from '../../helpers/organization-merge-conformance.js';
import { seedCrmAdmin } from '../../helpers/seed-crm.js';
import { TEST_ADMIN_ID } from '../../helpers/test-actors.js';
import { runWithTenantContext, type TenantContext } from '../../../src/tenancy/tenant-context.js';
import { makeTaskLinkMergeReassignCommand } from '../../../../packages/modules/tasks/src/backend/commands/task-link-merge-reassign.command.js';

/**
 * `specs/226-department-tasks/` FR-001, FR-007 — the link Command's lock on the
 * Task's row, over a real database, with each interleaving driven by explicit
 * steps: a second connection or an advisory lock holds one side, and the other
 * side is released once it is **seen** waiting in `pg_stat_activity` (or has
 * finished without waiting) — never after a sleep.
 *
 * - Two links of different records to a Task holding `TASK_LINKS_MAX - 1` end
 *   with `TASK_LINKS_MAX`: the row lock orders them, so the second counts the
 *   first. Without it both count the same number and both insert.
 * - Linking the survivor of an Organization merge to a Task while the merge
 *   moves that Task's link from the loser to the survivor finishes both. With
 *   `for update` the merge's foreign-key check (`key share`) waits on the link
 *   Command's row lock while the link Command waits on the merge's uncommitted
 *   unique key: a deadlock, which PostgreSQL breaks by failing one of them.
 */
describe('tasks — concurrent links of one Task (226)', () => {
  let h: BackendServerHandle;
  let other: { adminUserId: string; undo: () => void };
  const cookies = { b2b_session: 'stub-admin-session' };
  const API = '/api/v1/admin/tasks';
  const admin: TenantContext = { mode: 'all', actor: { kind: 'admin', id: TEST_ADMIN_ID } };
  const created: string[] = [];

  beforeAll(async () => {
    h = await setupBackendServer();
    other = await seedCrmAdmin(h.em(), 'links-concurrency-other', ['tasks:read', 'tasks:write']);
  });

  afterAll(async () => {
    if (created.length > 0) await mergeSql(h, `delete from "tasks" where "id" = any(?::uuid[])`, [`{${created.join(',')}}`]);
    other?.undo();
    await teardownBackendServer(h);
  });

  async function createTask(body: Record<string, unknown>): Promise<string> {
    const response = await h.app.inject({ method: 'POST', url: API, cookies, payload: body });
    expect(response.statusCode, response.body).toBe(201);
    const { id } = TaskDetailResponseSchema.parse(response.json()).data;
    created.push(id);
    return id;
  }

  const linkOrganization = (taskId: string, id: string) =>
    h.app.inject({ method: 'POST', url: `${API}/${taskId}/links`, cookies, payload: { kind: 'organization', id } });

  const storedLinks = (taskId: string) =>
    mergeSql<Array<{ record_id: string }>>(h, `select "record_id" from "task_record_links" where "task_id" = ?`, [taskId]);

  /** How many other sessions wait on a lock now, `wait_event` aside from `exclude`. */
  async function lockWaiters(exclude?: string): Promise<number> {
    const [row] = await mergeSql<Array<{ n: number }>>(
      h,
      `select count(*)::int as n from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and wait_event_type = 'Lock'
          and (?::text is null or wait_event <> ?::text)`,
      [exclude ?? null, exclude ?? null],
    );
    return Number(row?.n ?? 0);
  }

  /** Resolve once `ready()` holds, by observation; fail after ten seconds. */
  async function until(ready: () => Promise<boolean>, what: string): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (!(await ready())) {
      if (Date.now() > deadline) throw new Error(`timed out waiting until ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it(`two links of different records to a Task with ${TASK_LINKS_MAX - 1} links end with ${TASK_LINKS_MAX}, never more`, async () => {
    const organizations: string[] = [];
    for (let n = 0; n < TASK_LINKS_MAX + 1; n += 1) organizations.push(await insertCompanyOrganization(h, `Raced ${n}`));
    const taskId = await createTask({
      title: 'Nearly full',
      links: organizations.slice(0, TASK_LINKS_MAX - 1).map((id) => ({ kind: 'organization', id })),
    });

    // A second connection holds the Task's row. Each link then waits on it: at
    // its own row lock, or — with none — at its insert's foreign-key check,
    // after it has already counted the links.
    const holder = h.em().fork();
    await holder.begin();
    let outcomes: Array<Awaited<ReturnType<typeof linkOrganization>>>;
    try {
      await holder.execute(`select 1 from "tasks" where "id" = ? for update`, [taskId]);
      let finished = 0;
      const pending = Promise.all(
        organizations.slice(TASK_LINKS_MAX - 1).map((id) =>
          linkOrganization(taskId, id).finally(() => {
            finished += 1;
          }),
        ),
      );
      await until(async () => (await lockWaiters()) + finished >= 2, 'both links wait on the Task row');
      await holder.commit();
      outcomes = await pending;
    } catch (error) {
      await holder.rollback().catch(() => undefined);
      throw error;
    }

    expect(outcomes.map((response) => response.statusCode).sort()).toEqual([201, 422]);
    const refused = outcomes.find((response) => response.statusCode === 422)!;
    expect((refused.json() as { error: { code: string } }).error.code).toBe(ERROR_CODES.TASK_LINK_INVALID);
    expect(await storedLinks(taskId)).toHaveLength(TASK_LINKS_MAX);
  });

  it('links the survivor to a Task while the merge moves that Task’s link from the loser — both finish', async () => {
    const { survivorId, loserId } = await insertOrganizationPair(h);
    // The loser's link was made by somebody else, so the trigger below holds the link Command alone.
    const taskId = await createTask({ title: 'Linked to the loser' });
    await mergeSql(
      h,
      `insert into "task_record_links" ("task_id","record_kind","record_id","linked_by_admin_user_id") values (?, 'organization', ?, ?)`,
      [taskId, loserId, other.adminUserId],
    );

    // The link Command is held after it took the Task's row lock and counted,
    // just before its insert: a trigger waits on an advisory lock this test holds.
    const gate = Math.floor(Math.random() * 1_000_000_000);
    const trigger = `tasks_link_gate_${gate}`;
    await mergeSql(
      h,
      `create function "${trigger}"() returns trigger language plpgsql as $$
         begin perform pg_advisory_xact_lock_shared(${gate}); return new; end $$`,
    );
    await mergeSql(
      h,
      `create trigger "${trigger}" before insert on "task_record_links" for each row
         when (new."task_id" = '${taskId}' and new."record_id" = '${survivorId}' and new."linked_by_admin_user_id" = '${TEST_ADMIN_ID}')
         execute function "${trigger}"()`,
    );
    const holder = h.em().fork();
    await holder.begin();
    try {
      await holder.execute(`select pg_advisory_xact_lock(?)`, [gate]);

      // 1. The link Command takes the Task's row lock, counts, and waits at the gate.
      const linking = linkOrganization(taskId, survivorId);
      await until(async () => (await lockWaiters()) >= 1, 'the link Command waits at the gate');

      // 2. The merge moves the loser's link onto the survivor: its insert's
      //    foreign-key check meets the link Command's row lock. It is released
      //    once it waits there or has finished.
      let merged = false;
      const merging = runWithTenantContext(admin, () =>
        (h.container.cradle as unknown as { commandBus: { run<T>(command: Command<T>): Promise<T> } }).commandBus.run(
          makeTaskLinkMergeReassignCommand({
            mergeId: randomUUID(),
            hostType: 'organization',
            survivorId,
            loserId,
            hostContext: {},
            batchSize: 10,
          }),
        ),
      ).finally(() => {
        merged = true;
      });
      await until(async () => merged || (await lockWaiters('advisory')) >= 1, 'the merge waits on the Task row or finishes');

      // 3. The link Command goes on to its insert.
      await holder.commit();
      const [linked, moved] = await Promise.allSettled([linking, merging]);
      expect(moved.status, moved.status === 'rejected' ? String(moved.reason) : '').toBe('fulfilled');
      expect(linked.status).toBe('fulfilled');
      const response = (linked as PromiseFulfilledResult<Awaited<ReturnType<typeof linkOrganization>>>).value;
      expect([200, 201], response.body).toContain(response.statusCode);
    } catch (error) {
      await holder.rollback().catch(() => undefined);
      throw error;
    } finally {
      await mergeSql(h, `drop trigger if exists "${trigger}" on "task_record_links"`);
      await mergeSql(h, `drop function if exists "${trigger}"()`);
    }
    expect(await storedLinks(taskId)).toEqual([{ record_id: survivorId }]);
  });
});
