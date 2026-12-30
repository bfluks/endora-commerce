import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TASKS_EVENTS, type ReassignmentResult } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ADMIN_ID } from '../../helpers/test-actors.js';
import { PLATFORM_ADMIN_ROLE_ID } from '../../helpers/seed-admins.js';
import { AdminUser } from '../../helpers/package-entities.js';
import { withSystemScope } from '../../../src/tenancy/escape-hatch.js';

/**
 * `specs/228-bulk-owner-reassignment/` T060, T064 (research R-11, R-13) — what replacing people on
 * selected Tasks does to the Tasks, their events and the bell:
 * `POST /api/v1/admin/tasks/bulk/assignees/replace`.
 *
 * Every other assignee stays — an inactive one included, because only the recipient is checked
 * (FR-009) — and the recipient is on each Task once (FR-003). `tasks.task.assignees_changed.v1` is
 * sent as for a change by hand, because other modules' rules hang on it (FR-010), while the bell
 * gets one entry per person for the whole action instead of one per Task (FR-030, SC-003).
 */
describe('228 — tasks in bulk: replacing assignees [integration]', () => {
  let h: BackendServerHandle;
  const stamp = Date.now();
  const API = '/api/v1/admin/tasks';
  const PLATFORM = { b2b_session: 'stub-admin-session' };
  const people = { a: '', b: '', c: '', d: '', e: '', inactive: '' };
  const created: string[] = [];
  const extra: string[] = [];

  const sql = <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
    h.em().getConnection().execute<T[]>(query, params);

  /** A Task with these assignees, in this order; how they came to it is not under test. */
  const task = async (assignees: readonly string[], options: { draft?: boolean } = {}): Promise<string> => {
    const id = randomUUID();
    await sql(
      `insert into "tasks" ("id", "number", "title", "created_by_admin_user_id", "is_draft", "created_at", "updated_at")
       values (?, ?, ?, ?, ?, now(), now())`,
      [id, `TSK-R${id.slice(0, 8)}`, `reassign ${id}`, TEST_ADMIN_ID, options.draft ?? false],
    );
    for (const [index, adminUserId] of assignees.entries()) {
      await sql(
        `insert into "task_assignees" ("task_id", "admin_user_id", "assigned_at") values (?, ?, now() + (? || ' milliseconds')::interval)`,
        [id, adminUserId, String(index)],
      );
    }
    created.push(id);
    return id;
  };
  const assigneesOf = async (id: string): Promise<string[]> =>
    (
      await sql<{ admin_user_id: string }>(
        `select "admin_user_id" from "task_assignees" where "task_id" = ? order by "assigned_at", "admin_user_id"`,
        [id],
      )
    ).map((row) => row.admin_user_id);
  const replace = async (toAdminUserId: string, replaceAdminUserIds: readonly string[], ids: readonly string[]) => {
    const res = await h.app.inject({
      method: 'POST',
      url: `${API}/bulk/assignees/replace`,
      cookies: PLATFORM,
      payload: { toAdminUserId, replaceAdminUserIds, ids },
    });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: ReassignmentResult }).data;
  };
  const outcomeOf = (result: ReassignmentResult, id: string) => result.records.find((record) => record.id === id);
  const entriesOf = (id: string) =>
    sql<{ state_before: { assigneeIds: string[] }; state_after: Record<string, unknown> }>(
      `select "state_before", "state_after" from "audit_log_entries"
        where "action" = 'tasks.task.assignees_change' and "object_type" = 'task' and "object_id" = ?`,
      [id],
    );
  /** The bell entries of `kind` for one person, written since `since` (every one when omitted). */
  const bellOf = (adminUserId: string, kind: string, since = new Date(0)) =>
    sql<{ subject_type: string | null; subject_id: string | null; title: string; body: string | null; link_path: string | null; body_message: { key: string; params?: Record<string, unknown> } | null }>(
      `select "subject_type", "subject_id", "title", "body", "link_path", "body_message"
         from "admin_notifications" where "target_admin_user_id" = ? and "kind" = ? and "created_at" >= ?`,
      [adminUserId, kind, since],
    );
  /** Every `tasks.task.assignees_changed.v1` published while `fn` runs. */
  const eventsDuring = async <T>(fn: () => Promise<T>): Promise<{ result: T; events: Array<Record<string, unknown>> }> => {
    const events: Array<Record<string, unknown>> = [];
    const off = h.eventBus.on(TASKS_EVENTS.ASSIGNEES_CHANGED as never, (payload: unknown) => {
      events.push(payload as Record<string, unknown>);
    });
    try {
      return { result: await fn(), events };
    } finally {
      off();
    }
  };

  beforeAll(async () => {
    h = await setupBackendServer();
    await withSystemScope('228: seed the people of a task replacement', async () => {
      const em = h.orm.em.fork();
      const admin = (label: string, status: 'active' | 'inactive' = 'active') =>
        em.create(AdminUser, {
          email: `228-tsk-${label}-${stamp}@bulk.local`,
          passwordHash: 'x'.repeat(60),
          adminRoleId: PLATFORM_ADMIN_ROLE_ID,
          firstName: '228',
          lastName: label,
          status,
        } as Partial<AdminUser> as AdminUser);
      const made = { a: admin('a'), b: admin('b'), c: admin('c'), d: admin('d'), e: admin('e'), inactive: admin('inactive', 'inactive') };
      const others = Array.from({ length: 19 }, (_, index) => admin(`other-${index}`));
      await em.persist([...Object.values(made), ...others]).flush();
      for (const [key, person] of Object.entries(made)) people[key as keyof typeof people] = person.id;
      extra.push(...others.map((person) => person.id));
    });
  }, 120_000);

  afterAll(async () => {
    if (created.length > 0) await sql(`delete from "tasks" where "id" = any(?::uuid[])`, [`{${created.join(',')}}`]);
    await teardownBackendServer(h);
  });

  it('replaces A with B and keeps every other assignee, an inactive one included; B is on each Task once', async () => {
    const withInactive = await task([people.a, people.inactive]);
    const withC = await task([people.c, people.a]);
    const withB = await task([people.a, people.b]);

    const { result, events } = await eventsDuring(() => replace(people.b, [people.a], [withInactive, withC, withB]));

    expect(result.counts).toEqual({ moved: 3, unchanged: 0, skipped: 0 });
    expect(await assigneesOf(withInactive)).toEqual([people.inactive, people.b]);
    expect(await assigneesOf(withC)).toEqual([people.c, people.b]);
    expect(await assigneesOf(withB)).toEqual([people.b]);
    // The event of a change by hand, once per Task: who came, who went.
    expect(events.map(({ taskId, added, removed }) => ({ taskId, added, removed }))).toEqual([
      { taskId: withInactive, added: [people.b], removed: [people.a] },
      { taskId: withC, added: [people.b], removed: [people.a] },
      { taskId: withB, added: [], removed: [people.a] },
    ]);
    // One history entry each, the same action as by hand, carrying the action's operation id.
    expect(await entriesOf(withInactive)).toEqual([
      {
        state_before: { assigneeIds: [people.a, people.inactive] },
        state_after: { assigneeIds: [people.inactive, people.b], operationId: result.operationId },
      },
    ]);
  });

  it('gives B a Task with no assignee, and a Task with 20 assignees keeps 20', async () => {
    const nobody = await task([]);
    const full = await task([...extra, people.a]);

    const result = await replace(people.b, [people.a], [nobody, full]);

    expect(result.records).toEqual([
      { id: nobody, outcome: 'moved' },
      { id: full, outcome: 'moved' },
    ]);
    expect(await assigneesOf(nobody)).toEqual([people.b]);
    expect(await assigneesOf(full)).toEqual([...extra, people.b]);
  });

  it('leaves a Task already as asked unwritten, and skips one none of the ticked people holds any longer', async () => {
    const asAsked = await task([people.b, people.c]);
    const lost = await task([people.c]);
    const before = await sql<{ updated_at: Date }>(`select "updated_at" from "tasks" where "id" = ?`, [asAsked]);

    const { result, events } = await eventsDuring(() => replace(people.b, [people.a], [asAsked, lost]));

    expect(result.records).toEqual([
      { id: asAsked, outcome: 'unchanged' },
      { id: lost, outcome: 'skipped', reason: 'no_longer_held' },
    ]);
    expect(await assigneesOf(asAsked)).toEqual([people.b, people.c]);
    expect(await assigneesOf(lost)).toEqual([people.c]);
    expect(await entriesOf(asAsked)).toEqual([]);
    expect(await entriesOf(lost)).toEqual([]);
    expect(events).toEqual([]);
    expect(await sql(`select "updated_at" from "tasks" where "id" = ?`, [asAsked])).toEqual(before);
  });

  it('leaves each Task with one of two racing replacements of A, and the other reports it as no longer held', async () => {
    const ids = [await task([people.a]), await task([people.a, people.c]), await task([people.a])];

    const [toB, toE] = await Promise.all([replace(people.b, [people.a], ids), replace(people.e, [people.a], ids)]);

    for (const id of ids) {
      const now = await assigneesOf(id);
      const winner = now.includes(people.b) ? toB : toE;
      const loser = winner === toB ? toE : toB;
      expect(now.filter((who) => who === people.b || who === people.e), JSON.stringify(now)).toHaveLength(1);
      expect(now).not.toContain(people.a);
      expect(outcomeOf(winner, id)).toEqual({ id, outcome: 'moved' });
      expect(outcomeOf(loser, id)).toEqual({ id, outcome: 'skipped', reason: 'no_longer_held' });
      expect(await entriesOf(id)).toHaveLength(1);
    }
  });

  it('tells B and each person replaced once for the whole action, and nobody once per Task', async () => {
    const fromA = await Promise.all(Array.from({ length: 4 }, () => task([people.a])));
    const fromBoth = await task([people.a, people.c]);
    const fromInactive = await task([people.inactive]);
    const ownDraft = await task([people.a], { draft: true });
    const ids = [...fromA, fromBoth, fromInactive, ownDraft];
    const since = new Date();

    const result = await replace(people.d, [people.a, people.c, people.inactive], ids);

    expect(result.counts).toEqual({ moved: ids.length, unchanged: 0, skipped: 0 });
    // A draft is its creator's alone: it moves, and nobody is told about it (FR-010, as by hand).
    expect(await bellOf(people.d, 'tasks.bulk_assigned', since)).toEqual([
      expect.objectContaining({
        subject_type: null,
        subject_id: null,
        title: 'Tasks were assigned to you',
        body: 'Tasks: 6',
        body_message: expect.objectContaining({ key: 'notifications.bulk_assigned.recipient.body', params: { tasks: 6 } }),
        link_path: '/tasks/mine',
      }),
    ]);
    expect(await bellOf(people.a, 'tasks.bulk_assigned', since)).toEqual([
      expect.objectContaining({
        subject_type: null,
        subject_id: null,
        title: 'Your tasks were reassigned',
        body: 'Tasks: 5, now assigned to 228 d',
        body_message: expect.objectContaining({ params: { tasks: 5, recipient: '228 d' } }),
        link_path: null,
      }),
    ]);
    expect(await bellOf(people.c, 'tasks.bulk_assigned', since)).toHaveLength(1);
    // Inactive, the actor, and somebody from or to whom nothing moved: told nothing.
    expect(await bellOf(people.inactive, 'tasks.bulk_assigned')).toEqual([]);
    expect(await bellOf(TEST_ADMIN_ID, 'tasks.bulk_assigned')).toEqual([]);
    expect(await bellOf(people.b, 'tasks.bulk_assigned', since)).toEqual([]);
    // No entry per Task: the single assignment's own bell stays silent ...
    expect(await bellOf(people.d, 'tasks.task.assigned')).toEqual([]);
    // ... while an assignment by hand still rings it, once.
    const byHand = await h.app.inject({
      method: 'PATCH',
      url: `${API}/${fromA[0]}`,
      cookies: PLATFORM,
      payload: { addAssigneeIds: [people.b] },
    });
    expect(byHand.statusCode, byHand.body).toBe(200);
    expect(await bellOf(people.b, 'tasks.task.assigned', since)).toHaveLength(1);
  });

  it('tells nobody when the actor is the recipient, and still tells the person replaced', async () => {
    const id = await task([people.c]);
    const since = new Date();

    const result = await replace(TEST_ADMIN_ID, [people.c], [id]);

    expect(result.counts.moved).toBe(1);
    expect(await bellOf(TEST_ADMIN_ID, 'tasks.bulk_assigned')).toEqual([]);
    expect(await bellOf(people.c, 'tasks.bulk_assigned', since)).toHaveLength(1);
  });
});
