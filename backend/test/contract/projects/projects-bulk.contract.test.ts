import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reassignmentResultSchema, recordSelectionHoldersSchema } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { PLATFORM_ADMIN_ROLE_ID } from '../../helpers/seed-admins.js';
import { seedCrmAdmin } from '../../helpers/seed-crm.js';
import { AdminUser } from '../../helpers/package-entities.js';
import { withSystemScope } from '../../../src/tenancy/escape-hatch.js';
import { callProjects, createProject, deleteProjects } from '../../integration/projects/helpers.js';

/**
 * `specs/228-bulk-owner-reassignment/` T074 — the selection action on projects as the API answers
 * it (`contracts/admin-api.md` §1.2, §1.3): the gate, one answer for hidden, deleted and unknown
 * ids (FR-024), a recipient refused for the whole request (FR-008), and holders counted over
 * the records the actor sees only.
 */
describe('228 — projects in bulk: answers and permissions [contract]', () => {
  let h: BackendServerHandle;
  const stamp = Date.now();
  const people = { a: '', b: '', c: '', inactive: '' };
  let writer: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  let reader: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  const created: string[] = [];

  const sql = <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
    h.em().getConnection().execute<T[]>(query, params);
  const project = async (members: string[], visibility: 'everyone' | 'members_and_listed' = 'everyone') => {
    const made = await createProject(h, {
      title: `228 bulk ${randomUUID().slice(0, 6)}`,
      visibility,
      members: members.map((adminUserId) => ({ adminUserId, roleIds: [] })),
    });
    created.push(made.id);
    return made.id;
  };
  const membersOf = async (projectId: string) =>
    (await sql<{ admin_user_id: string }>(`select "admin_user_id" from "project_members" where "project_id" = ?`, [projectId]))
      .map((row) => row.admin_user_id)
      .sort();
  const replace = (cookies: Record<string, string>, payload: Record<string, unknown>) =>
    callProjects(h, 'POST', '/bulk/members/replace', { cookies, payload });
  const holders = (cookies: Record<string, string>, ids: string[]) =>
    callProjects(h, 'POST', '/bulk/members/holders', { cookies, payload: { ids } });

  beforeAll(async () => {
    h = await setupBackendServer();
    await withSystemScope('228: seed the people of the projects bulk contract', async () => {
      const em = h.orm.em.fork();
      const admin = (label: string, status = 'active') =>
        em.create(AdminUser, {
          email: `228-prjc-${label}-${stamp}@bulk.local`,
          passwordHash: 'x'.repeat(60),
          adminRoleId: PLATFORM_ADMIN_ROLE_ID,
          firstName: '228',
          lastName: label,
          status,
        } as Partial<AdminUser> as AdminUser);
      const made = { a: admin('a'), b: admin('b'), c: admin('c'), inactive: admin('inactive', 'inactive') };
      await em.persist(Object.values(made)).flush();
      for (const [key, person] of Object.entries(made)) people[key as keyof typeof people] = person.id;
    });
    // Sees every organisation, but not a project kept to its members: it is not `projects:see_all`.
    writer = await seedCrmAdmin(h.em(), 'prj228-writer', ['projects:read', 'projects:write']);
    reader = await seedCrmAdmin(h.em(), 'prj228-reader', ['projects:read']);
  }, 120_000);

  afterAll(async () => {
    writer.undo();
    reader.undo();
    await deleteProjects(h, created);
    await teardownBackendServer(h);
  });

  it('refuses both routes without projects:write, and serves them with it', async () => {
    const id = await project([people.a]);
    const body = { toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [id] };

    expect((await replace(reader.cookies, body)).statusCode).toBe(403);
    expect((await holders(reader.cookies, [id])).statusCode).toBe(403);
    expect(await membersOf(id)).toEqual([people.a]);
    // The positive control.
    expect((await holders(writer.cookies, [id])).statusCode).toBe(200);
    expect((await replace(writer.cookies, body)).statusCode).toBe(200);
  });

  it('answers a hidden, a deleted and an unknown project alike, with the request’s id only, and moves the others', async () => {
    const visible = await project([people.a]);
    const hidden = await project([people.a], 'members_and_listed');
    const deleted = await project([people.a]);
    expect((await callProjects(h, 'DELETE', `/${deleted}`)).statusCode).toBe(204);
    const unknown = randomUUID();

    const res = await replace(writer.cookies, {
      toAdminUserId: people.b,
      replaceAdminUserIds: [people.a],
      ids: [hidden, visible, deleted, unknown],
    });

    expect(res.statusCode, res.body).toBe(200);
    const result = reassignmentResultSchema.parse((res.json() as { data: unknown }).data);
    expect(result.records).toEqual([
      { id: hidden, outcome: 'skipped', reason: 'not_available' },
      { id: visible, outcome: 'moved' },
      { id: deleted, outcome: 'skipped', reason: 'not_available' },
      { id: unknown, outcome: 'skipped', reason: 'not_available' },
    ]);
    expect(result.counts).toEqual({ moved: 1, unchanged: 0, skipped: 3 });
    expect(await membersOf(hidden)).toEqual([people.a]);
  });

  it('refuses an inactive or unknown recipient for the whole request and writes nothing', async () => {
    const id = await project([people.a]);
    for (const toAdminUserId of [people.inactive, randomUUID()]) {
      const res = await replace(writer.cookies, { toAdminUserId, replaceAdminUserIds: [people.a], ids: [id] });
      expect(res.statusCode, res.body).toBe(422);
      expect((res.json() as { error: { code: string } }).error.code).toBe('PROJECT_MEMBER_INVALID');
    }
    expect(await membersOf(id)).toEqual([people.a]);
  });

  it('counts the holders over the projects the actor sees only', async () => {
    const one = await project([people.a, people.c]);
    const two = await project([people.a]);
    const empty = await project([]);
    // Hidden from the writer: neither its members nor its count may show.
    const hidden = await project([people.a, people.b], 'members_and_listed');

    const res = await holders(writer.cookies, [one, two, empty, hidden, randomUUID()]);

    expect(res.statusCode, res.body).toBe(200);
    const answer = recordSelectionHoldersSchema.parse((res.json() as { data: unknown }).data);
    expect(answer.withoutHolder).toBe(1);
    expect(answer.holders.map(({ adminUserId, count, active }) => ({ adminUserId, count, active })).sort((x, y) => x.adminUserId.localeCompare(y.adminUserId))).toEqual(
      [
        { adminUserId: people.a, count: 2, active: true },
        { adminUserId: people.c, count: 1, active: true },
      ].sort((x, y) => x.adminUserId.localeCompare(y.adminUserId)),
    );
    expect(answer.holders.find((holder) => holder.adminUserId === people.a)?.name).toBe('228 a');
  });
});
