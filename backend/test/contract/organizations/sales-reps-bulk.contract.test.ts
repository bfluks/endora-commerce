import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES, type ReassignmentResult } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { withSystemScope } from '../../../src/tenancy/escape-hatch.js';
import { PLATFORM_ADMIN_ROLE_ID } from '../../helpers/seed-admins.js';
import { ADMIN_COOKIES } from '../../helpers/test-actors.js';
import { AdminRole, AdminUser } from '../../helpers/package-entities.js';
import { mergeFreezeState } from '../../../../packages/platform/dist/tenancy/merge-freeze.js';

/**
 * `specs/228-bulk-owner-reassignment/` T046 (FR-002, FR-004, FR-005, FR-008, FR-024, FR-028, R-17) —
 * `POST /api/v1/admin/organizations/bulk/sales-reps/replace` and `…/holders`: who may call them,
 * what each record answers, and what the holders' counts cover.
 */
describe('228 — organisations in bulk: replace representatives [contract]', () => {
  let h: BackendServerHandle;
  const stamp = Date.now().toString().slice(-9);
  const BASE = '/api/v1/admin/organizations/bulk/sales-reps';
  const PLATFORM = 'stub-admin-session';
  const NARROWED = `stub-228-narrowed-${stamp}`;
  const people = { a: '', b: '', c: '', d: '', inactive: '', removed: '' };
  let roleId = '';
  let rolePermissionsBefore: string[] | null = null;

  const sql = <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
    h.em().fork().getConnection().execute<T[]>(query, params);
  const post = (path: 'replace' | 'holders', payload: object, session = PLATFORM) =>
    h.app.inject({ method: 'POST', url: `${BASE}/${path}`, cookies: { b2b_session: session }, payload });
  const replace = async (payload: { toAdminUserId: string; replaceAdminUserIds: string[]; ids: string[] }) => {
    const res = await post('replace', payload);
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: ReassignmentResult }).data;
  };

  async function organization(options: { personal?: boolean; deleted?: boolean; mergedInto?: string } = {}): Promise<string> {
    const id = randomUUID();
    await sql(
      `insert into "organizations"
         ("id","name","tax_id","status","vat_status","is_personal","registered_address","path","deleted_at",
          "merged_into_organization_id","merged_at","merge_id","created_at","updated_at")
       values (?, ?, ?, 'active', 'vat_payer', ?, '{"street":"x","city":"x","postalCode":"x","country":"PL"}'::jsonb, ?, ?, ?, ?, ?, now(), now())`,
      [
        id,
        `B228 ${stamp} ${id.slice(0, 6)}`,
        options.personal ? null : `B228${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        options.personal === true,
        `/${id}/`,
        options.deleted || options.mergedInto ? new Date() : null,
        options.mergedInto ?? null,
        options.mergedInto ? new Date() : null,
        options.mergedInto ? randomUUID() : null,
      ],
    );
    return id;
  }
  async function represented(...holders: string[]): Promise<string> {
    const id = await organization();
    for (const [index, adminUserId] of holders.entries()) await represent(id, adminUserId, index);
    return id;
  }
  async function represent(organizationId: string, adminUserId: string, minute = 0): Promise<void> {
    await sql(
      `insert into "organization_sales_rep_assignments" ("id","organization_id","admin_user_id","created_at","ordered_at") values (?, ?, ?, now(), ?)`,
      [randomUUID(), organizationId, adminUserId, new Date(Date.UTC(2026, 0, 1, 12, minute))],
    );
  }
  const holdersOf = async (organizationId: string) =>
    (
      await sql<{ admin_user_id: string }>(
        `select "admin_user_id" from "organization_sales_rep_assignments" where "organization_id" = ? order by "ordered_at", "admin_user_id"`,
        [organizationId],
      )
    ).map((row) => row.admin_user_id);
  const entryCount = async (ids: readonly string[]) =>
    (
      await sql<{ n: number }>(
        `select count(*)::int as "n" from "audit_log_entries" where "object_type" = 'organization' and "object_id" in (?) and "action" = 'organization.sales_rep_replace'`,
        [ids],
      )
    )[0]!.n;

  beforeAll(async () => {
    h = await setupBackendServer();
    await withSystemScope('228: people and a narrowed representative', async () => {
      const em = h.orm.em.fork();
      const admin = (label: string, extra: Partial<AdminUser> = {}, adminRoleId = PLATFORM_ADMIN_ROLE_ID) =>
        em.create(AdminUser, {
          email: `228-bulk-org-${label}-${stamp}@bulk.local`,
          passwordHash: 'x'.repeat(60),
          adminRoleId,
          firstName: '228',
          lastName: label,
          ...extra,
        } as Partial<AdminUser> as AdminUser);
      const created = {
        a: admin('a'),
        b: admin('b'),
        c: admin('c'),
        d: admin('d'),
        inactive: admin('inactive', { status: 'inactive' }),
        removed: admin('removed', { deletedAt: new Date() }),
      };
      await em.persist(Object.values(created)).flush();
      for (const [key, person] of Object.entries(created)) people[key as keyof typeof people] = person.id;

      // A sales representative holding the permission: their reach is narrowed to their organisations.
      let role = await em.findOne(AdminRole, { code: 'sales_representative' });
      const grants = ['organizations:assign-sales-rep'];
      if (!role) {
        role = em.create(AdminRole, { code: 'sales_representative', name: 'Sales Representative', permissions: grants });
      } else {
        rolePermissionsBefore = [...role.permissions];
        role.permissions = Array.from(new Set([...role.permissions, ...grants]));
      }
      await em.persist(role).flush();
      roleId = role.id;
      const narrowed = admin('narrowed', {}, role.id);
      await em.persist(narrowed).flush();
      ADMIN_COOKIES[NARROWED] = { adminUserId: narrowed.id };
    });
  }, 120_000);

  afterAll(async () => {
    delete ADMIN_COOKIES[NARROWED];
    mergeFreezeState.clear();
    if (rolePermissionsBefore !== null) {
      const before = rolePermissionsBefore;
      await withSystemScope('228: restore the sales representative role', async () => {
        const em = h.orm.em.fork();
        const role = await em.findOneOrFail(AdminRole, { id: roleId });
        role.permissions = before;
        await em.flush();
      });
    }
    await teardownBackendServer(h);
  });

  it.each(['replace', 'holders'] as const)('answers 403 to a narrowed actor holding the permission on %s, and writes nothing', async (path) => {
    const id = await represented(people.a);
    const payload = path === 'replace' ? { toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [id] } : { ids: [id] };

    const res = await post(path, payload, NARROWED);

    expect(res.statusCode, res.body).toBe(403);
    expect(await holdersOf(id)).toEqual([people.a]);
    // Positive control: the platform administrator is answered.
    expect((await post(path, payload)).statusCode).toBe(200);
  });

  it.each(['replace', 'holders'] as const)('answers 403 without organizations:assign-sales-rep on %s', async (path) => {
    const id = await represented(people.a);
    const payload = path === 'replace' ? { toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [id] } : { ids: [id] };
    expect((await post(path, payload, 'stub-restricted-admin-session')).statusCode).toBe(403);
    expect(await holdersOf(id)).toEqual([people.a]);
  });

  it('replaces the ticked A and D, leaves the others, skips one none of them holds and gives B to one with nobody', async () => {
    const both = await represented(people.c, people.a, people.d);
    const onlyA = await represented(people.a, people.c);
    const neither = await represented(people.c);
    const nobody = await represented();

    const result = await replace({ toAdminUserId: people.b, replaceAdminUserIds: [people.a, people.d], ids: [both, onlyA, neither, nobody] });

    expect(result.records).toEqual([
      { id: both, outcome: 'moved' },
      { id: onlyA, outcome: 'moved' },
      { id: neither, outcome: 'skipped', reason: 'no_longer_held' },
      { id: nobody, outcome: 'moved' },
    ]);
    expect(result.counts).toEqual({ moved: 3, unchanged: 0, skipped: 1 });
    expect(await holdersOf(both)).toEqual([people.c, people.b]);
    expect(await holdersOf(onlyA)).toEqual([people.b, people.c]);
    expect(await holdersOf(neither)).toEqual([people.c]);
    expect(await holdersOf(nobody)).toEqual([people.b]);
    // One entry per moved organisation, all with the action's operation id.
    const operations = await sql<{ operation_id: string }>(
      `select "state_after"->>'operationId' as "operation_id" from "audit_log_entries"
        where "action" = 'organization.sales_rep_replace' and "object_id" in (?)`,
      [[both, onlyA, neither, nobody]],
    );
    expect(operations.map((row) => row.operation_id)).toEqual([result.operationId, result.operationId, result.operationId]);
  });

  it('answers an unknown, a deleted and a merged-away organisation alike, with nothing but the id', async () => {
    const survivor = await represented(people.a);
    const unknown = randomUUID();
    const deleted = await organization({ deleted: true });
    await represent(deleted, people.a);
    const merged = await organization({ mergedInto: survivor });
    await represent(merged, people.a);
    const personal = await organization({ personal: true });

    const result = await replace({ toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [unknown, deleted, merged, personal] });

    expect(result.records).toEqual([
      { id: unknown, outcome: 'skipped', reason: 'not_available' },
      { id: deleted, outcome: 'skipped', reason: 'not_available' },
      { id: merged, outcome: 'skipped', reason: 'not_available' },
      { id: personal, outcome: 'skipped', reason: 'personal_organization' },
    ]);
    expect(await holdersOf(deleted)).toEqual([people.a]);
    expect(await holdersOf(merged)).toEqual([people.a]);
  });

  it('answers an organisation being merged as temporarily locked, and moves the others', async () => {
    const frozen = await represented(people.a);
    const free = await represented(people.a);
    mergeFreezeState.freeze('organization', frozen, randomUUID());
    try {
      const result = await replace({ toAdminUserId: people.b, replaceAdminUserIds: [people.a], ids: [frozen, free] });
      expect(result.records).toEqual([
        { id: frozen, outcome: 'skipped', reason: 'temporarily_locked' },
        { id: free, outcome: 'moved' },
      ]);
    } finally {
      mergeFreezeState.unfreeze('organization', frozen);
    }
    expect(await holdersOf(frozen)).toEqual([people.a]);
  });

  it.each([
    ['inactive', () => people.inactive],
    ['removed', () => people.removed],
    ['unknown', () => randomUUID()],
  ])('refuses a recipient who is %s with 422 ORGANIZATION_SALES_REP_NOT_ELIGIBLE and writes nothing', async (_label, to) => {
    const ids = [await represented(people.a), await represented()];

    const res = await post('replace', { toAdminUserId: to(), replaceAdminUserIds: [people.a], ids });

    expect(res.statusCode, res.body).toBe(422);
    expect((res.json() as { error: { code: string } }).error.code).toBe(ERROR_CODES.ORGANIZATION_SALES_REP_NOT_ELIGIBLE);
    expect(await holdersOf(ids[0]!)).toEqual([people.a]);
    expect(await holdersOf(ids[1]!)).toEqual([]);
    expect(await entryCount(ids)).toBe(0);
  });

  it('answers 400 when the recipient is among the people replaced', async () => {
    const id = await represented(people.a);
    const res = await post('replace', { toAdminUserId: people.a, replaceAdminUserIds: [people.a], ids: [id] });
    expect(res.statusCode, res.body).toBe(400);
  });

  it('counts the present holders over visible organisations only, and those with nobody', async () => {
    const first = await represented(people.a, people.c);
    const second = await represented(people.a, people.inactive);
    const nobody = await represented();
    const deleted = await organization({ deleted: true });
    await represent(deleted, people.a);
    await represent(deleted, people.d);
    const merged = await organization({ mergedInto: first });
    await represent(merged, people.a);

    const res = await post('holders', { ids: [first, second, nobody, deleted, merged, randomUUID()] });

    expect(res.statusCode, res.body).toBe(200);
    const data = (res.json() as {
      data: { holders: Array<{ adminUserId: string; name: string; active: boolean; count: number }>; withoutHolder: number };
    }).data;
    expect(data.withoutHolder).toBe(1);
    expect(new Map(data.holders.map((holder) => [holder.adminUserId, [holder.count, holder.active, holder.name]]))).toEqual(
      new Map([
        [people.a, [2, true, '228 a']],
        [people.c, [1, true, '228 c']],
        [people.inactive, [1, false, '228 inactive']],
      ]),
    );
    // D represents only the deleted organisation: not mentioned at all.
    expect(res.body).not.toContain(people.d);
  });
});
