import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  type RecordHolders,
  type ReassignmentResult,
  type TaskContextDescriptor,
  type TaskContextRegistryPort,
} from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ADMIN_ID } from '../../helpers/test-actors.js';
import { PLATFORM_ADMIN_ROLE_ID } from '../../helpers/seed-admins.js';
import { seedCrmAdmin } from '../../helpers/seed-crm.js';
import { AdminUser } from '../../helpers/package-entities.js';
import { withSystemScope } from '../../../src/tenancy/escape-hatch.js';

/**
 * `specs/228-bulk-owner-reassignment/` T062 (`contracts/admin-api.md` §1.2, §1.3) —
 * `POST /api/v1/admin/tasks/bulk/assignees/replace` and `…/holders`: their answers, their gate
 * and their refusals.
 *
 * The actor is the platform administrator, who holds `tasks:see_private` and so sees somebody
 * else's private Task — which is `private_or_draft`, never changed. Somebody else's draft is seen
 * by nobody but its creator, so it answers as a hidden, a deleted and an unknown Task do:
 * `not_available`, with nothing but the id (FR-024). A probe context makes a Task hidden from the
 * actor, and another one hidden from the recipient only (FR-008: B must see the Task's record).
 */
describe('228 — tasks in bulk: POST …/tasks/bulk/assignees/{replace,holders} [contract]', () => {
  let h: BackendServerHandle;
  const stamp = Date.now();
  const API = '/api/v1/admin/tasks';
  const PLATFORM = { b2b_session: 'stub-admin-session' };
  const people = { a: '', b: '', c: '', other: '', inactive: '', removed: '', noRead: '' };
  let reader: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  let noRead: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  const created: string[] = [];
  const contexts = { shown: randomUUID(), hidden: randomUUID(), blindToB: randomUUID() };

  const sql = <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
    h.em().getConnection().execute<T[]>(query, params);
  const task = async (
    assignees: readonly string[],
    options: { creator?: string; draft?: boolean; private?: boolean; context?: string } = {},
  ): Promise<string> => {
    const id = randomUUID();
    await sql(
      `insert into "tasks" ("id", "number", "title", "created_by_admin_user_id", "is_draft", "is_private",
                            "context_type", "context_id", "created_at", "updated_at")
       values (?, ?, ?, ?, ?, ?, ?, ?, now(), now())`,
      [
        id,
        `TSK-B${id.slice(0, 8)}`,
        `bulk ${id}`,
        options.creator ?? TEST_ADMIN_ID,
        options.draft ?? false,
        options.private ?? false,
        options.context ? 'bulk_probe' : null,
        options.context ?? null,
      ],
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
  const post = (path: 'replace' | 'holders', cookies: Record<string, string>, payload: unknown) =>
    h.app.inject({ method: 'POST', url: `${API}/bulk/assignees/${path}`, cookies, payload: payload as Record<string, unknown> });
  const resultOf = (res: { statusCode: number; body: string; json: () => unknown }) => {
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: ReassignmentResult }).data;
  };
  const entriesOf = (ids: readonly string[]) =>
    sql<{ object_id: string }>(
      `select "object_id" from "audit_log_entries" where "action" = 'tasks.task.assignees_change' and "object_id" = any(?::text[])`,
      [`{${ids.join(',')}}`],
    );

  beforeAll(async () => {
    h = await setupBackendServer();
    const probe: TaskContextDescriptor = {
      contextType: 'bulk_probe',
      ownerModuleId: 'crm',
      allVisibleContextIds: async () => [contexts.shown, contexts.blindToB],
      visibleContextIds: async (ids) => new Set(ids.filter((id) => id === contexts.shown || id === contexts.blindToB)),
      canSeeAs: async (adminUserId, id) => id === contexts.shown || (id === contexts.blindToB && adminUserId !== people.b),
      canChangeTasks: async () => true,
      describe: async (ids) => new Map(ids.map((id) => [id, { label: `Probe ${id.slice(0, 4)}`, href: `/probe/${id}`, groups: new Map() }])),
    };
    h.container.resolve<TaskContextRegistryPort>('taskContextRegistry').register(probe);
    await withSystemScope('228: seed the people of the tasks bulk contract', async () => {
      const em = h.orm.em.fork();
      const admin = (label: string, extra: Partial<AdminUser> = {}) =>
        em.create(AdminUser, {
          email: `228-tskc-${label}-${stamp}@bulk.local`,
          passwordHash: 'x'.repeat(60),
          adminRoleId: PLATFORM_ADMIN_ROLE_ID,
          firstName: '228',
          lastName: label,
          ...extra,
        } as Partial<AdminUser> as AdminUser);
      const made = {
        a: admin('a'),
        b: admin('b'),
        c: admin('c'),
        other: admin('other'),
        inactive: admin('inactive', { status: 'inactive' }),
        removed: admin('removed', { deletedAt: new Date() }),
      };
      await em.persist(Object.values(made)).flush();
      for (const [key, person] of Object.entries(made)) people[key as keyof typeof people] = person.id;
    });
    reader = await seedCrmAdmin(h.em(), `228-task-reader-${stamp}`, ['tasks:read']);
    noRead = await seedCrmAdmin(h.em(), `228-task-noread-${stamp}`, ['crm:read']);
    people.noRead = noRead.adminUserId;
  }, 120_000);

  afterAll(async () => {
    if (created.length > 0) await sql(`delete from "tasks" where "id" = any(?::uuid[])`, [`{${created.join(',')}}`]);
    reader?.undo();
    noRead?.undo();
    await teardownBackendServer(h);
  });

  it('answers a hidden, a deleted, an unknown Task and somebody else’s draft alike, a visible private Task of somebody else as private or draft, and moves the rest', async () => {
    const hidden = await task([people.a], { context: contexts.hidden });
    const deleted = await task([people.a]);
    await sql(`delete from "tasks" where "id" = ?`, [deleted]);
    const unknown = randomUUID();
    const othersDraft = await task([people.a], { creator: people.other, draft: true });
    const othersPrivate = await task([], { creator: people.other, private: true });
    const ownPrivate = await task([TEST_ADMIN_ID], { private: true });
    const free = await task([people.a, people.c]);
    const inContext = await task([people.a], { context: contexts.shown });

    const result = resultOf(
      await post('replace', PLATFORM, {
        toAdminUserId: people.b,
        replaceAdminUserIds: [people.a, TEST_ADMIN_ID],
        ids: [hidden, deleted, unknown, othersDraft, othersPrivate, ownPrivate, free, inContext],
      }),
    );

    expect(result.records).toEqual([
      { id: hidden, outcome: 'skipped', reason: 'not_available' },
      { id: deleted, outcome: 'skipped', reason: 'not_available' },
      { id: unknown, outcome: 'skipped', reason: 'not_available' },
      { id: othersDraft, outcome: 'skipped', reason: 'not_available' },
      { id: othersPrivate, outcome: 'skipped', reason: 'private_or_draft' },
      // Private: assigned to nobody but its creator, so the recipient cannot be given it.
      { id: ownPrivate, outcome: 'skipped', reason: 'private_or_draft' },
      { id: free, outcome: 'moved' },
      { id: inContext, outcome: 'moved' },
    ]);
    expect(result.counts).toEqual({ moved: 2, unchanged: 0, skipped: 6 });
    expect(await assigneesOf(hidden)).toEqual([people.a]);
    expect(await assigneesOf(othersDraft)).toEqual([people.a]);
    expect(await assigneesOf(ownPrivate)).toEqual([TEST_ADMIN_ID]);
    expect(await assigneesOf(free)).toEqual([people.c, people.b]);
    expect((await entriesOf([hidden, othersDraft, othersPrivate, ownPrivate])).length).toBe(0);
  });

  it('skips a Task whose record the recipient cannot see, and moves one whose record they can', async () => {
    const blind = await task([people.a], { context: contexts.blindToB });
    const seen = await task([people.a], { context: contexts.shown });

    const result = resultOf(await post('replace', PLATFORM, { toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [blind, seen] }));

    expect(result.records).toEqual([
      { id: blind, outcome: 'skipped', reason: 'recipient_no_record_access' },
      { id: seen, outcome: 'moved' },
    ]);
    expect(await assigneesOf(blind)).toEqual([people.a]);
    // Another recipient who sees the record takes it.
    const toC = resultOf(await post('replace', PLATFORM, { toAdminUserId: people.c, replaceAdminUserIds: [people.a], ids: [blind] }));
    expect(toC.records).toEqual([{ id: blind, outcome: 'moved' }]);
  });

  it.each([
    ['inactive', () => people.inactive],
    ['removed', () => people.removed],
    ['unknown', () => randomUUID()],
    ['without tasks:read', () => people.noRead],
  ])('refuses a recipient who is %s with 422 TASK_ASSIGNEE_INVALID and writes nothing', async (_label, recipient) => {
    const id = await task([people.a]);

    const res = await post('replace', PLATFORM, { toAdminUserId: recipient(), replaceAdminUserIds: [people.a], ids: [id] });

    expect(res.statusCode, res.body).toBe(422);
    expect(res.json().error.code).toBe(ERROR_CODES.TASK_ASSIGNEE_INVALID);
    expect(await assigneesOf(id)).toEqual([people.a]);
    expect(await entriesOf([id])).toEqual([]);
  });

  it('refuses a request outside its shape with 400 and writes nothing', async () => {
    const id = await task([people.a]);
    const tooMany = Array.from({ length: 201 }, () => randomUUID());

    for (const payload of [
      { toAdminUserId: people.b, replaceAdminUserIds: [people.a, people.b], ids: [id] },
      { toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [] },
      { toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: tooMany },
      { toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [id, id] },
    ]) {
      const res = await post('replace', PLATFORM, payload);
      expect(res.statusCode, res.body).toBe(400);
    }
    expect((await post('holders', PLATFORM, { ids: tooMany })).statusCode).toBe(400);
    expect(await assigneesOf(id)).toEqual([people.a]);
  });

  it('is tasks:write’s: a holder of tasks:read only is refused both routes, and nothing is written', async () => {
    const id = await task([people.a]);

    const replaced = await post('replace', reader.cookies, { toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [id] });
    const holders = await post('holders', reader.cookies, { ids: [id] });

    expect(replaced.statusCode, replaced.body).toBe(403);
    expect(holders.statusCode, holders.body).toBe(403);
    expect(await assigneesOf(id)).toEqual([people.a]);
  });

  it('lists the present holders of the Tasks the actor can see, with counts, inactive ones marked', async () => {
    const ids = [
      await task([people.a, people.inactive]),
      await task([people.a]),
      await task([]),
      await task([people.c], { context: contexts.hidden }),
      await task([people.c], { creator: people.other, draft: true }),
    ];

    const res = await post('holders', PLATFORM, { ids: [...ids, randomUUID()] });

    expect(res.statusCode, res.body).toBe(200);
    const { holders, withoutHolder } = (res.json() as { data: RecordHolders }).data;
    expect(withoutHolder).toBe(1);
    // C holds only Tasks the actor cannot see: not named.
    expect(holders).toEqual([
      { adminUserId: people.a, name: '228 a', active: true, count: 2 },
      { adminUserId: people.inactive, name: '228 inactive', active: false, count: 1 },
    ]);
  });
});
