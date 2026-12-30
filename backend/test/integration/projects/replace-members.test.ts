import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ProjectRoleResponseSchema, type ProjectDetail, type ReassignmentResult } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { PLATFORM_ADMIN_ROLE_ID } from '../../helpers/seed-admins.js';
import { assignToCrmBook, seedCrmAdmin, seedCrmOrganization, seedCrmSalesRep } from '../../helpers/seed-crm.js';
import { TEST_ADMIN_ID } from '../../helpers/test-actors.js';
import { withModulesDeactivated } from '../../helpers/modules-deactivated.js';
import { AdminUser } from '../../helpers/package-entities.js';
import { withSystemScope } from '../../../src/tenancy/escape-hatch.js';
import { callProjects, createProject, deleteProjects, getProject } from './helpers.js';

/**
 * `specs/228-bulk-owner-reassignment/` T070, T072, T076 — the selection action on projects as it
 * lands in the database: the people replaced, the roles the recipient ends with, the rows that stay,
 * the recipient's own check (FR-008, Q-12), the locks, and the bell (FR-030).
 */
describe('228 — projects: replace members in bulk [integration]', () => {
  let h: BackendServerHandle;
  const stamp = Date.now();
  const people = { a: '', a2: '', b: '', c: '', d: '', e: '' };
  const created: string[] = [];
  const roles = { b: '', a: '', archived: '' };
  type Access = { loadVisible: (id: string) => Promise<unknown>; assertVisibleUnderLock: (...args: unknown[]) => Promise<void> };
  let access: Access;
  const original: Partial<Access> = {};

  const sql = <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
    h.em().getConnection().execute<T[]>(query, params);
  const replace = async (toAdminUserId: string, replaceAdminUserIds: string[], ids: readonly string[], cookies?: Record<string, string>) => {
    const res = await callProjects(h, 'POST', '/bulk/members/replace', {
      payload: { toAdminUserId, replaceAdminUserIds, ids },
      ...(cookies ? { cookies } : {}),
    });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: ReassignmentResult }).data;
  };
  const project = async (members: Array<{ adminUserId: string; roleIds: string[] }>, extra: Record<string, unknown> = {}) => {
    const made = await createProject(h, { title: `228 ${randomUUID().slice(0, 6)}`, visibility: 'everyone', members, ...extra });
    created.push(made.id);
    return made;
  };
  const memberRows = (projectId: string) =>
    sql<{ id: string; admin_user_id: string }>(`select "id", "admin_user_id" from "project_members" where "project_id" = ? order by "admin_user_id"`, [
      projectId,
    ]);
  const rolesOf = (detail: ProjectDetail, adminUserId: string) =>
    detail.members
      .filter((member) => member.adminUser.id === adminUserId)
      .map((member) => member.roles.map((role) => role.id).sort());
  const memberSets = async (projectId: string) =>
    (await h.auditLogService.query({ objectType: 'project', objectId: projectId })).filter(
      (entry) => entry.action === 'projects.project.member_set',
    );
  const bellOf = (adminUserId: string) =>
    sql<{ subject_id: string | null; link_path: string | null; body_message: { key: string; params?: Record<string, unknown> } | null }>(
      `select "subject_id", "link_path", "body_message" from "admin_notifications"
        where "target_admin_user_id" = ? and "kind" = 'projects.bulk_members_replaced'`,
      [adminUserId],
    );
  const newRole = async (label: string) => {
    const res = await callProjects(h, 'POST', '/roles', { payload: { defaultName: `228 ${label} ${stamp}`, name: {} } });
    expect(res.statusCode, res.body).toBe(201);
    return ProjectRoleResponseSchema.parse(res.json()).data.id;
  };

  beforeAll(async () => {
    h = await setupBackendServer();
    access = h.container.resolve<Access>('projectsAccess');
    original.loadVisible = access.loadVisible;
    original.assertVisibleUnderLock = access.assertVisibleUnderLock;
    await withSystemScope('228: seed the people of a member replacement', async () => {
      const em = h.orm.em.fork();
      const admin = (label: string) =>
        em.create(AdminUser, {
          email: `228-prj-${label}-${stamp}@bulk.local`,
          passwordHash: 'x'.repeat(60),
          adminRoleId: PLATFORM_ADMIN_ROLE_ID,
          firstName: '228',
          lastName: label,
        } as Partial<AdminUser> as AdminUser);
      const made = { a: admin('a'), a2: admin('a2'), b: admin('b'), c: admin('c'), d: admin('d'), e: admin('e') };
      await em.persist(Object.values(made)).flush();
      for (const [key, person] of Object.entries(made)) people[key as keyof typeof people] = person.id;
    });
    roles.b = await newRole('b');
    roles.a = await newRole('a');
    roles.archived = await newRole('archived');
  }, 120_000);

  afterEach(() => {
    access.loadVisible = original.loadVisible!;
    access.assertVisibleUnderLock = original.assertVisibleUnderLock!;
  });

  afterAll(async () => {
    await deleteProjects(h, created);
    await teardownBackendServer(h);
  });

  it('gives B B’s and A’s roles, an archived one included, keeps an inactive C and the ids of members who stay', async () => {
    const made = await project([
      { adminUserId: people.a, roleIds: [roles.a, roles.archived] },
      { adminUserId: people.b, roleIds: [roles.b] },
      { adminUserId: people.c, roleIds: [] },
    ]);
    // Archived after it was given: it stays on A, and travels to B, but is not handed out anew by hand.
    expect((await callProjects(h, 'POST', `/roles/${roles.archived}/archive`)).statusCode).toBeLessThan(300);
    await sql(`update "admin_users" set "status" = 'inactive' where "id" = ?`, [people.c]);
    const before = await memberRows(made.id);
    try {
      const result = await replace(people.b, [people.a], [made.id]);

      expect(result.records).toEqual([{ id: made.id, outcome: 'moved' }]);
      const after = await getProject(h, made.id);
      expect(rolesOf(after, people.b)).toEqual([[roles.b, roles.a, roles.archived].sort()]);
      expect(after.members.map((member) => member.adminUser.id).sort()).toEqual([people.b, people.c].sort());
      const stays = (rows: Array<{ id: string; admin_user_id: string }>) => rows.filter((row) => row.admin_user_id !== people.a);
      expect(stays(await memberRows(made.id))).toEqual(stays(before));
      expect(await memberSets(made.id)).toHaveLength(1);
    } finally {
      await sql(`update "admin_users" set "status" = 'active' where "id" = ?`, [people.c]);
      await callProjects(h, 'POST', `/roles/${roles.archived}/restore`);
    }
  });

  it('puts B into a project without members, without a role; and leaves one already as asked unwritten', async () => {
    const empty = await project([]);
    const asked = await project([{ adminUserId: people.b, roleIds: [roles.b] }, { adminUserId: people.c, roleIds: [] }]);
    const askedVersion = asked.configurationVersion;

    const result = await replace(people.b, [people.a], [empty.id, asked.id]);

    expect(result.records).toEqual([
      { id: empty.id, outcome: 'moved' },
      { id: asked.id, outcome: 'unchanged' },
    ]);
    expect(rolesOf(await getProject(h, empty.id), people.b)).toEqual([[]]);
    const after = await getProject(h, asked.id);
    expect(after.configurationVersion).toBe(askedVersion);
    expect(await memberSets(asked.id)).toEqual([]);
  });

  it('skips a project whose replaced person left between the read and the lock, and writes nothing', async () => {
    const made = await project([{ adminUserId: people.a, roleIds: [] }, { adminUserId: people.c, roleIds: [] }]);
    const load = original.loadVisible!;
    access.loadVisible = async function (this: unknown, id: string) {
      const row = await load.call(access, id);
      await sql(`delete from "project_members" where "project_id" = ? and "admin_user_id" = ?`, [id, people.a]);
      return row;
    };

    const result = await replace(people.b, [people.a], [made.id]);

    expect(result.records).toEqual([{ id: made.id, outcome: 'skipped', reason: 'no_longer_held' }]);
    expect((await memberRows(made.id)).map((row) => row.admin_user_id)).toEqual([people.c]);
  });

  it('lets a failure other than not-found on one project stop none of the others', async () => {
    const failing = await project([{ adminUserId: people.a, roleIds: [] }]);
    const fine = await project([{ adminUserId: people.a, roleIds: [] }]);
    const assert = original.assertVisibleUnderLock!;
    access.assertVisibleUnderLock = async function (this: unknown, ...args: unknown[]) {
      if (args[1] === failing.id) throw new Error('228: the database went away for one project');
      return assert.apply(access, args);
    };

    const result = await replace(people.b, [people.a], [failing.id, fine.id]);

    expect(result.records).toEqual([
      { id: failing.id, outcome: 'skipped', reason: 'could_not_change' },
      { id: fine.id, outcome: 'moved' },
    ]);
    expect((await memberRows(failing.id)).map((row) => row.admin_user_id)).toEqual([people.a]);
  });

  it('waits for a role delete that holds a role being moved, then moves', async () => {
    const made = await project([{ adminUserId: people.a, roleIds: [roles.a] }]);
    const fork = h.orm.em.fork();
    await fork.begin();
    try {
      await fork.getConnection().execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [`projects.role:${roles.a}`], 'all', fork.getTransactionContext());
      let settled = false;
      const pending = replace(people.b, [people.a], [made.id]).then((result) => {
        settled = true;
        return result;
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(settled).toBe(false);
      await fork.rollback();
      expect((await pending).records).toEqual([{ id: made.id, outcome: 'moved' }]);
    } finally {
      if (fork.isInTransaction()) await fork.rollback();
    }
  });

  describe('B must be able to open the project (FR-008, Q-12)', () => {
    it('skips it for a B without projects:read, and for a limited B out of reach or on a project without organisations', async () => {
      const orgIn = await seedCrmOrganization(h.em(), '228 in reach');
      const orgOut = await seedCrmOrganization(h.em(), '228 out of reach');
      const reader = await seedCrmAdmin(h.em(), 'prj228-noread', ['projects:write']);
      const rep = await seedCrmSalesRep(h.em(), [orgIn], ['projects:read']);
      // Governed by somebody else, so out of the limited B's reach (issue #305).
      const unbook = await assignToCrmBook(h.em(), [orgOut]);
      try {
        const internal = await project([{ adminUserId: people.a, roleIds: [] }]);
        const outside = await project([{ adminUserId: people.a, roleIds: [] }], { organizationIds: [orgIn, orgOut] });
        const inside = await project([{ adminUserId: people.a, roleIds: [] }], { organizationIds: [orgIn] });

        const noRead = await replace(reader.adminUserId, [people.a], [inside.id]);
        const limited = await replace(rep.adminUserId, [people.a], [internal.id, outside.id, inside.id]);

        expect(noRead.records).toEqual([{ id: inside.id, outcome: 'skipped', reason: 'recipient_no_record_access' }]);
        // The positive control: in reach of every organisation, the limited B is put in.
        expect(limited.records).toEqual([
          { id: internal.id, outcome: 'skipped', reason: 'recipient_no_record_access' },
          { id: outside.id, outcome: 'skipped', reason: 'recipient_no_record_access' },
          { id: inside.id, outcome: 'moved' },
        ]);
        expect((await memberRows(outside.id)).map((row) => row.admin_user_id)).toEqual([people.a]);
      } finally {
        await unbook();
        reader.undo();
        rep.undo();
      }
    });

    it('keeps saving members by hand as it was: an inactive member still refuses the whole set', async () => {
      const made = await project([{ adminUserId: people.c, roleIds: [] }]);
      await sql(`update "admin_users" set "status" = 'inactive' where "id" = ?`, [people.c]);
      try {
        const res = await callProjects(h, 'PUT', `/${made.id}/members`, {
          payload: { members: [{ adminUserId: people.c, roleIds: [] }, { adminUserId: people.b, roleIds: [] }] },
        });
        expect(res.statusCode, res.body).toBe(422);
        expect((res.json() as { error: { code: string } }).error.code).toBe('PROJECT_MEMBER_INVALID');
        expect((await memberRows(made.id)).map((row) => row.admin_user_id)).toEqual([people.c]);
      } finally {
        await sql(`update "admin_users" set "status" = 'active' where "id" = ?`, [people.c]);
      }
    });
  });

  describe('the bell (FR-030, T076)', () => {
    it('tells B once and each active person replaced once, about counts only; nobody else', async () => {
      const recipient = people.d;
      const both = await project([{ adminUserId: people.e, roleIds: [] }, { adminUserId: people.a2, roleIds: [] }]);
      const onlyA = await project([{ adminUserId: people.e, roleIds: [] }]);
      const actorToo = await project([{ adminUserId: people.e, roleIds: [] }, { adminUserId: TEST_ADMIN_ID, roleIds: [] }]);
      await sql(`update "admin_users" set "status" = 'inactive' where "id" = ?`, [people.a2]);
      try {
        const result = await replace(recipient, [people.e, people.a2, TEST_ADMIN_ID], [both.id, onlyA.id, actorToo.id]);

        expect(result.counts.moved).toBe(3);
        expect(await bellOf(recipient)).toEqual([
          {
            subject_id: null,
            link_path: '/projects?memberId=me',
            body_message: expect.objectContaining({ key: 'notifications.bulk_members_replaced.recipient.body', params: { projects: 3 } }),
          },
        ]);
        // The positive control: an active person replaced is told, once, of all three.
        expect(await bellOf(people.e)).toEqual([
          {
            subject_id: null,
            link_path: null,
            body_message: expect.objectContaining({ params: { projects: 3, recipient: '228 d' } }),
          },
        ]);
        expect(await bellOf(people.a2)).toEqual([]);
        expect(await bellOf(TEST_ADMIN_ID)).toEqual([]);
      } finally {
        await sql(`update "admin_users" set "status" = 'active' where "id" = ?`, [people.a2]);
      }
    });

    it('writes no entry while admin_notifications is off, and still moves the projects', async () => {
      const made = await project([{ adminUserId: people.a2, roleIds: [] }]);
      const before = (await bellOf(people.c)).length;

      const result = await withModulesDeactivated(['admin_notifications'], () => replace(people.c, [people.a2], [made.id]));

      expect(result.records).toEqual([{ id: made.id, outcome: 'moved' }]);
      expect(await bellOf(people.c)).toHaveLength(before);
    });
  });
});
