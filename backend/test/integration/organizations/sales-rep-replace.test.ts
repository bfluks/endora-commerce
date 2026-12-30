import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@endora-commerce/contracts';
import type { Command } from '@endora-commerce/platform/commands';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { PLATFORM_ADMIN_ROLE_ID } from '../../helpers/seed-admins.js';
import { AdminUser } from '../../helpers/package-entities.js';
import { withSystemScope } from '../../../src/tenancy/escape-hatch.js';
import { TEST_ADMIN_ID } from '../../helpers/test-actors.js';
import { withModulesDeactivated } from '../../helpers/modules-deactivated.js';
import { expectNoAuditValues } from '@endora-commerce/test-kit/audit';
import { ORGANIZATION_AUDIT_KEYS } from '../../../../packages/modules/organizations/src/backend/services/organization-audit-state.js';
import { mergeFreezeState } from '../../../../packages/platform/dist/tenancy/merge-freeze.js';
import {
  makeReplaceSalesRepsCommand,
  makeUnassignSalesRepCommand,
  type ReplaceSalesRepsOutcome,
} from '../../../../packages/modules/organizations/src/backend/commands/sales-rep-assignment.commands.js';

/**
 * `specs/228-bulk-owner-reassignment/` T044 (FR-003, FR-018, research R-9) —
 * `organization.sales_rep_replace` against the database: one transaction and
 * one audit entry; the person who takes over gets the earliest place of those
 * replaced and of their own, and appears once; nobody else's row moves; the
 * organisation has a representative after every statement, so its governor row
 * stays; a branch is not touched; refusals and a fault write nothing.
 */
describe('228 — organization.sales_rep_replace [integration]', () => {
  let h: BackendServerHandle;
  const stamp = Date.now();
  const people = { a: '', b: '', c: '', d: '', inactive: '' };
  /** The guard below raises only for organisations whose name starts with this. */
  const PREFIX = `R228 ${stamp}`;

  const cradle = () => h.container.cradle as unknown as { commandBus: { run<T>(command: Command<T>): Promise<T> } };
  const sql = <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
    h.em().fork().getConnection().execute<T[]>(query, params);

  async function organization(options: { personal?: boolean; parent?: { id: string; path: string }; deleted?: boolean } = {}) {
    const id = randomUUID();
    const path = `${options.parent ? options.parent.path : '/'}${id}/`;
    await sql(
      `insert into "organizations"
         ("id","name","tax_id","status","vat_status","is_personal","registered_address","path","parent_id","deleted_at","created_at","updated_at")
       values (?, ?, ?, 'active', 'vat_payer', ?, '{"street":"x","city":"x","postalCode":"x","country":"PL"}'::jsonb, ?, ?, ?, now(), now())`,
      [
        id,
        `${PREFIX} ${id.slice(0, 6)}`,
        options.personal ? null : `R228${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        options.personal === true,
        path,
        options.parent?.id ?? null,
        options.deleted ? new Date() : null,
      ],
    );
    return { id, path };
  }

  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));
  /** A representative row with a given place; `created_at` is deliberately unrelated to it. */
  async function represent(organizationId: string, adminUserId: string, orderedAt: Date): Promise<string> {
    const id = randomUUID();
    await sql(
      `insert into "organization_sales_rep_assignments" ("id","organization_id","admin_user_id","created_at","ordered_at")
       values (?, ?, ?, ?, ?)`,
      [id, organizationId, adminUserId, at(59), orderedAt],
    );
    return id;
  }

  const rows = async (organizationId: string) =>
    (
      await sql<{ id: string; admin_user_id: string; ordered_at: Date | string }>(
        `select "id", "admin_user_id", "ordered_at" from "organization_sales_rep_assignments"
          where "organization_id" = ? order by "ordered_at", "admin_user_id", "id"`,
        [organizationId],
      )
    ).map((row) => ({ ...row, ordered_at: new Date(row.ordered_at) }));
  const entries = (organizationId: string) =>
    sql<{ action: string; state_before: Record<string, unknown> | null; state_after: Record<string, unknown> | null }>(
      `select "action", "state_before", "state_after" from "audit_log_entries"
        where "object_type" = 'organization' and "object_id" = ? and "action" like 'organization.sales_rep%'`,
      [organizationId],
    );
  const governorOf = async (organizationId: string) =>
    (await sql<{ g: string }>(`select "governor_id"::text as "g" from "organization_reach_governor" where "organization_id" = ?`, [organizationId]))[0]?.g ?? null;

  const command = (organizationId: string, replace: readonly string[], to: string = people.b, operationId: string = randomUUID()) =>
    makeReplaceSalesRepsCommand(
      { adminUsers: h.container.cradle['adminUserReadPort' as never] as never },
      { organizationId, toAdminUserId: to, replaceAdminUserIds: replace, operationId },
    );
  const replace = (organizationId: string, replaceIds: readonly string[], to?: string, operationId?: string) =>
    cradle().commandBus.run<ReplaceSalesRepsOutcome>(command(organizationId, replaceIds, to, operationId));

  beforeAll(async () => {
    h = await setupBackendServer();
    await withSystemScope('228: seed the replacement people', async () => {
      const em = h.orm.em.fork();
      const admin = (label: string, status = 'active') =>
        em.create(AdminUser, {
          email: `228-rep-${label}-${stamp}@bulk.local`,
          passwordHash: 'x'.repeat(60),
          adminRoleId: PLATFORM_ADMIN_ROLE_ID,
          firstName: '228',
          lastName: label,
          status,
        } as Partial<AdminUser> as AdminUser);
      const created = { a: admin('a'), b: admin('b'), c: admin('c'), d: admin('d'), inactive: admin('inactive', 'inactive') };
      await em.persist(Object.values(created)).flush();
      for (const [key, person] of Object.entries(created)) people[key as keyof typeof people] = person.id;
    });
    // FR-018: an organisation of this test never has no representative after any statement. A
    // statement trigger sees every intermediate state of the transaction, which a read after the
    // commit cannot.
    await sql(`
      create or replace function "r228_never_without_representative"() returns trigger language plpgsql as $$
      begin
        if exists (
          select 1 from (select distinct "organization_id" from "r228_old") gone
            join "organizations" o on o."id" = gone."organization_id"
           where o."name" like '${PREFIX}%'
             and not exists (select 1 from "organization_sales_rep_assignments" a where a."organization_id" = gone."organization_id")
        ) then
          raise exception 'r228: an organisation was left without a representative';
        end if;
        return null;
      end $$;`);
    await sql(`drop trigger if exists "r228_never_without_representative" on "organization_sales_rep_assignments"`);
    await sql(`create trigger "r228_never_without_representative" after delete on "organization_sales_rep_assignments"
      referencing old table as "r228_old" for each statement execute function "r228_never_without_representative"()`);
  }, 120_000);

  afterAll(async () => {
    if (h) {
      await sql(`drop trigger if exists "r228_never_without_representative" on "organization_sales_rep_assignments"`);
      await sql(`drop function if exists "r228_never_without_representative"()`);
    }
    mergeFreezeState.clear();
    await teardownBackendServer(h);
  });

  it('the guard works: removing the last representative one by one is caught (positive control)', async () => {
    const org = await organization();
    await represent(org.id, people.a, at(1));
    await expect(cradle().commandBus.run(makeUnassignSalesRepCommand({ organizationId: org.id, adminUserId: people.a }))).rejects.toThrow(
      /without a representative/,
    );
  });

  it('replaces A with B in one entry: B takes A\'s place, the others keep theirs, the governor row stays', async () => {
    const org = await organization();
    await represent(org.id, people.c, at(1));
    await represent(org.id, people.a, at(2));
    const dRow = await represent(org.id, people.d, at(3));
    const operationId = randomUUID();

    const outcome = await replace(org.id, [people.a], people.b, operationId);

    expect(outcome).toEqual({ outcome: 'moved', replacedAdminUserIds: [people.a] });
    expect((await rows(org.id)).map((row) => [row.admin_user_id, row.ordered_at.toISOString()])).toEqual([
      [people.c, at(1).toISOString()],
      [people.b, at(2).toISOString()],
      [people.d, at(3).toISOString()],
    ]);
    expect((await rows(org.id)).find((row) => row.admin_user_id === people.d)?.id).toBe(dRow);
    expect(await entries(org.id)).toEqual([
      {
        action: 'organization.sales_rep_replace',
        state_before: { adminUserIds: [people.a] },
        state_after: { adminUserIds: [people.b], operationId },
      },
    ]);
    expect(await governorOf(org.id)).toBe(org.id);
  });

  it('records identifiers only, under classified keys (audit-state.md, T051)', async () => {
    const org = await organization();
    await represent(org.id, people.a, at(1));
    await replace(org.id, [people.a]);
    const recorded = await entries(org.id);
    expect(recorded).toHaveLength(1);
    expectNoAuditValues(
      recorded.map((entry) => ({ action: entry.action, stateBefore: entry.state_before as never, stateAfter: entry.state_after as never })),
      [`${PREFIX} ${org.id.slice(0, 6)}`, '228 a', '228 b', org.id],
    );
    for (const state of [recorded[0]!.state_before, recorded[0]!.state_after]) {
      for (const key of Object.keys(state ?? {})) expect(ORGANIZATION_AUDIT_KEYS.has(key), key).toBe(true);
    }
  });

  it('gives B the earliest place of several replaced and of B\'s own, once, keeping B\'s row', async () => {
    const org = await organization();
    await represent(org.id, people.c, at(1));
    await represent(org.id, people.a, at(3));
    await represent(org.id, people.d, at(2));
    const bRow = await represent(org.id, people.b, at(4));

    const outcome = await replace(org.id, [people.a, people.d]);

    expect(outcome).toEqual({ outcome: 'moved', replacedAdminUserIds: [people.d, people.a] });
    const after = await rows(org.id);
    expect(after.map((row) => [row.admin_user_id, row.ordered_at.toISOString()])).toEqual([
      [people.c, at(1).toISOString()],
      [people.b, at(2).toISOString()],
    ]);
    expect(after[1]!.id).toBe(bRow);
  });

  it('replaces the only representative without a moment of none', async () => {
    const org = await organization();
    await represent(org.id, people.a, at(5));

    await replace(org.id, [people.a]);

    expect((await rows(org.id)).map((row) => [row.admin_user_id, row.ordered_at.toISOString()])).toEqual([[people.b, at(5).toISOString()]]);
    expect(await governorOf(org.id)).toBe(org.id);
  });

  it('gives an organisation with nobody B (FR-005)', async () => {
    const org = await organization();
    expect(await replace(org.id, [people.a])).toEqual({ outcome: 'moved', replacedAdminUserIds: [] });
    expect((await rows(org.id)).map((row) => row.admin_user_id)).toEqual([people.b]);
    expect(await governorOf(org.id)).toBe(org.id);
  });

  it.each([
    ['B already there and A gone: unchanged', [['b', 1]], { outcome: 'unchanged' }],
    ['held by somebody else meanwhile: no_longer_held', [['c', 1]], { outcome: 'skipped', reason: 'no_longer_held' }],
  ] as const)('%s, and writes nothing', async (_label, seeded, expected) => {
    const org = await organization();
    for (const [person, minute] of seeded) await represent(org.id, people[person], at(minute));
    const before = await rows(org.id);

    expect(await replace(org.id, [people.a])).toEqual({ ...expected, replacedAdminUserIds: [] });

    expect(await rows(org.id)).toEqual(before);
    expect(await entries(org.id)).toEqual([]);
  });

  it('moves a parent only: a branch A represents keeps A', async () => {
    const parent = await organization();
    const branch = await organization({ parent });
    await represent(parent.id, people.a, at(1));
    await represent(branch.id, people.a, at(1));

    await replace(parent.id, [people.a]);

    expect((await rows(parent.id)).map((row) => row.admin_user_id)).toEqual([people.b]);
    expect((await rows(branch.id)).map((row) => row.admin_user_id)).toEqual([people.a]);
    expect(await entries(branch.id)).toEqual([]);
  });

  it.each([
    ['a personal organisation', 422, ERROR_CODES.ORGANIZATION_PERSONAL, () => organization({ personal: true })],
    ['an unknown organisation', 404, ERROR_CODES.NOT_FOUND, async () => ({ id: randomUUID(), path: '' })],
    ['a deleted organisation', 404, ERROR_CODES.NOT_FOUND, () => organization({ deleted: true })],
  ] as const)('refuses %s and writes nothing', async (_label, status, code, make) => {
    const org = await make();
    await expect(replace(org.id, [people.a])).rejects.toMatchObject({ statusCode: status, code });
    expect(await rows(org.id)).toEqual([]);
    expect(await entries(org.id)).toEqual([]);
  });

  it('refuses an organisation being merged with 409 RECORD_MERGE_IN_PROGRESS and writes nothing', async () => {
    const org = await organization();
    await represent(org.id, people.a, at(1));
    mergeFreezeState.freeze('organization', org.id, randomUUID());
    try {
      await expect(replace(org.id, [people.a])).rejects.toMatchObject({ statusCode: 409, code: ERROR_CODES.RECORD_MERGE_IN_PROGRESS });
    } finally {
      mergeFreezeState.unfreeze('organization', org.id);
    }
    expect((await rows(org.id)).map((row) => row.admin_user_id)).toEqual([people.a]);
    // Positive control: once the merge is over, the same replacement goes through.
    expect((await replace(org.id, [people.a])).outcome).toBe('moved');
  });

  it.each([
    ['inactive', () => people.inactive],
    ['unknown', () => randomUUID()],
  ])('refuses a recipient who is %s with 422 ORGANIZATION_SALES_REP_NOT_ELIGIBLE and writes nothing', async (_label, to) => {
    const org = await organization();
    await represent(org.id, people.a, at(1));
    await expect(replace(org.id, [people.a], to())).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.ORGANIZATION_SALES_REP_NOT_ELIGIBLE,
    });
    expect((await rows(org.id)).map((row) => row.admin_user_id)).toEqual([people.a]);
  });

  it('leaves the old state when the transaction fails after the replacement', async () => {
    const org = await organization();
    await represent(org.id, people.c, at(1));
    await represent(org.id, people.a, at(2));
    const before = await rows(org.id);
    const real = command(org.id, [people.a]);
    const failing: Command<unknown> = {
      ...real,
      run: async (ctx) => {
        await real.run(ctx);
        throw new Error('injected after the replacement');
      },
    };

    await expect(cradle().commandBus.run(failing)).rejects.toThrow('injected after the replacement');

    expect(await rows(org.id)).toEqual(before);
    expect(await entries(org.id)).toEqual([]);
  });

  describe('the bell (T048, FR-030, SC-003)', () => {
    const bellOf = (adminUserId: string) =>
      sql<{ subject_type: string | null; subject_id: string | null; title: string; body: string | null; link_path: string | null; body_message: { key: string; params?: Record<string, unknown> } | null }>(
        `select "subject_type", "subject_id", "title", "body", "link_path", "body_message"
           from "admin_notifications" where "target_admin_user_id" = ? and "kind" = 'organizations.bulk_sales_reps_replaced'`,
        [adminUserId],
      );
    const bulk = async (toAdminUserId: string, replaceAdminUserIds: string[], ids: string[]) => {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/admin/organizations/bulk/sales-reps/replace',
        cookies: { b2b_session: 'stub-admin-session' },
        payload: { toAdminUserId, replaceAdminUserIds, ids },
      });
      expect(res.statusCode, res.body).toBe(200);
      return (res.json() as { data: { counts: { moved: number } } }).data;
    };
    /** Fresh people per case, so counts in the bell are this case's only. */
    async function newPeople(...labels: Array<[string, string?]>): Promise<string[]> {
      return withSystemScope('228: people of one bell case', async () => {
        const em = h.orm.em.fork();
        const made = labels.map(([label, status]) =>
          em.create(AdminUser, {
            email: `228-bell-${label}-${randomUUID().slice(0, 8)}@bulk.local`,
            passwordHash: 'x'.repeat(60),
            adminRoleId: PLATFORM_ADMIN_ROLE_ID,
            firstName: '228',
            lastName: label,
            status: status ?? 'active',
          } as Partial<AdminUser> as AdminUser),
        );
        await em.persist(made).flush();
        return made.map((person) => person.id);
      });
    }

    it('gives the recipient and each person replaced one entry, naming no organisation; the actor none', async () => {
      const [a, d, b] = await newPeople(['a'], ['d'], ['b']);
      const ids: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const org = await organization();
        await represent(org.id, a!, at(1));
        if (i === 0) await represent(org.id, d!, at(2));
        ids.push(org.id);
      }
      const actorOwn = await organization();
      await represent(actorOwn.id, TEST_ADMIN_ID, at(1));

      expect((await bulk(b!, [a!, d!, TEST_ADMIN_ID], [...ids, actorOwn.id])).counts.moved).toBe(4);

      expect(await bellOf(b!)).toEqual([
        expect.objectContaining({
          subject_type: null,
          subject_id: null,
          body: 'Organizations: 4',
          body_message: expect.objectContaining({ key: 'notifications.bulk_sales_reps_replaced.recipient.body', params: { organizations: 4 } }),
          link_path: '/organizations',
        }),
      ]);
      expect(await bellOf(a!)).toEqual([
        expect.objectContaining({ subject_id: null, body: 'Organizations: 3, now represented by 228 b', link_path: null }),
      ]);
      expect(await bellOf(d!)).toEqual([expect.objectContaining({ body: 'Organizations: 1, now represented by 228 b' })]);
      // The actor was replaced on one of them and is told nothing.
      expect(await bellOf(TEST_ADMIN_ID)).toEqual([]);
      for (const id of ids) expect(JSON.stringify(await bellOf(b!))).not.toContain(id);
    });

    it('tells an inactive person replaced nothing, while an active one beside them is told', async () => {
      const [gone, active, b] = await newPeople(['gone', 'inactive'], ['active'], ['b']);
      const org = await organization();
      await represent(org.id, gone!, at(1));
      await represent(org.id, active!, at(2));

      await bulk(b!, [gone!, active!], [org.id]);

      expect(await bellOf(gone!)).toEqual([]);
      expect(await bellOf(active!)).toHaveLength(1);
      expect(await bellOf(b!)).toHaveLength(1);
    });

    it('tells nobody when nothing moved', async () => {
      const [a, c, b] = await newPeople(['a'], ['c'], ['b']);
      const org = await organization();
      await represent(org.id, c!, at(1));

      expect((await bulk(b!, [a!], [org.id])).counts.moved).toBe(0);

      expect(await bellOf(b!)).toEqual([]);
      expect(await bellOf(a!)).toEqual([]);
    });

    it('writes no entry while admin_notifications is off, and still replaces', async () => {
      const [a, b] = await newPeople(['a'], ['b']);
      const org = await organization();
      await represent(org.id, a!, at(1));

      const result = await withModulesDeactivated(['admin_notifications'], () => bulk(b!, [a!], [org.id]));

      expect(result.counts.moved).toBe(1);
      expect((await rows(org.id)).map((row) => row.admin_user_id)).toEqual([b]);
      expect(await bellOf(b!)).toEqual([]);
      expect(await bellOf(a!)).toEqual([]);
    });
  });
});
