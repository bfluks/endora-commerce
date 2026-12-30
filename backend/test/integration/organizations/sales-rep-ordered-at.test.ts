import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EntityManager } from '@mikro-orm/postgresql';
import { Migration20261230T150858OrganizationsSalesRepOrderedAt } from '@endora-commerce/mod-organizations/migrations';
import { setupTestDb, type TestDb } from '../../helpers/test-db.js';

/**
 * `specs/228-bulk-owner-reassignment/` T040 (data-model §2, research R-9) — the
 * place of a sales representative in an organisation's order,
 * `organization_sales_rep_assignments.ordered_at`.
 *
 * - The backfill keeps today's order, which is the order of `created_at`.
 * - It does not set off the reach governor's maintenance: that trigger fires on
 *   every update of the table and rebuilds the governor rows of every
 *   organisation the statement touched, which on a large table is one rebuild
 *   of everything for a column the governor does not read. Afterwards the
 *   trigger works again.
 * - A row written afterwards goes last; `down()` works and `up()` runs again.
 */
describe('organizations — the sales representatives\' order migration', () => {
  let db: TestDb;
  let em: EntityManager;

  async function run(direction: 'up' | 'down'): Promise<void> {
    const migration = new Migration20261230T150858OrganizationsSalesRepOrderedAt(em.getDriver(), em.config);
    await migration[direction]();
    for (const query of migration.getQueries()) await em.execute(query as string);
  }

  async function organization(): Promise<string> {
    const id = randomUUID();
    await em.execute(
      `insert into "organizations"
         ("id","name","tax_id","status","vat_status","is_personal","registered_address","path","created_at","updated_at")
       values (?, ?, ?, 'active', 'vat_payer', false, '{}'::jsonb, ?, now(), now())`,
      [id, `Ordered at ${id.slice(0, 6)}`, `OA${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`, `/${id}/`],
    );
    return id;
  }

  const at = (day: number) => new Date(Date.UTC(2026, 0, day));
  async function assign(organizationId: string, adminUserId: string, createdAt: Date): Promise<void> {
    await em.execute(
      `insert into "organization_sales_rep_assignments" ("id","organization_id","admin_user_id","created_at") values (?, ?, ?, ?)`,
      [randomUUID(), organizationId, adminUserId, createdAt],
    );
  }
  const ordered = async (organizationId: string) =>
    (
      (await em.execute(
        `select "admin_user_id" from "organization_sales_rep_assignments" where "organization_id" = ? order by "ordered_at", "admin_user_id"`,
        [organizationId],
      )) as Array<{ admin_user_id: string }>
    ).map((row) => row.admin_user_id);
  const columnExists = async () =>
    (
      (await em.execute(
        `select count(*)::int as "n" from information_schema.columns
          where table_name = 'organization_sales_rep_assignments' and column_name = 'ordered_at'`,
      )) as Array<{ n: number }>
    )[0]!.n === 1;
  const indexExists = async () =>
    (
      (await em.execute(`select count(*)::int as "n" from pg_indexes where indexname = 'orgsa_organization_ordered_idx'`)) as Array<{
        n: number;
      }>
    )[0]!.n === 1;
  const governorOf = async (organizationId: string) =>
    ((await em.execute(`select "governor_id"::text as "g" from "organization_reach_governor" where "organization_id" = ?`, [organizationId])) as Array<{
      g: string;
    }>)[0]?.g ?? null;

  beforeAll(async () => {
    db = await setupTestDb();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    em = await db.beginTx();
  });
  afterEach(async () => {
    await db.rollbackTx();
  });

  it('down() drops the column and its index, and up() puts them back', async () => {
    await run('down');
    expect(await columnExists()).toBe(false);
    expect(await indexExists()).toBe(false);

    await run('up');
    expect(await columnExists()).toBe(true);
    expect(await indexExists()).toBe(true);
  });

  it('keeps today\'s order: the backfill is the date of assignment, whatever the ids say', async () => {
    await run('down');
    const org = await organization();
    // Ids that sort against the dates, so an order by id or by insertion would show.
    const [first, second, third] = ['f0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003'];
    await assign(org, second!, at(5));
    await assign(org, third!, at(9));
    await assign(org, first!, at(1));

    await run('up');

    expect(await ordered(org)).toEqual([first, second, third]);
    const rows = (await em.execute(
      `select count(*)::int as "n" from "organization_sales_rep_assignments" where "organization_id" = ? and "ordered_at" = "created_at"`,
      [org],
    )) as Array<{ n: number }>;
    expect(rows[0]!.n).toBe(3);
  });

  it('does not rebuild the reach governor during the backfill, and its maintenance works afterwards', async () => {
    await run('down');
    const org = await organization();
    await assign(org, randomUUID(), at(1));
    // Count the rebuilds: every one starts by deleting from the governor table.
    await em.execute(`create temp table "r228_rebuilds" ("n" int) on commit drop`);
    await em.execute(`create or replace function pg_temp."r228_count"() returns trigger language plpgsql as $$
      begin insert into "r228_rebuilds" values (1); return null; end $$`);
    await em.execute(`create trigger "r228_count" after delete on "organization_reach_governor"
      for each statement execute function pg_temp."r228_count"()`);

    await run('up');
    const during = ((await em.execute(`select count(*)::int as "n" from "r228_rebuilds"`)) as Array<{ n: number }>)[0]!.n;

    // Positive control: a write to the table after the migration rebuilds its organisation's row.
    const other = await organization();
    await assign(other, randomUUID(), at(2));
    const after = ((await em.execute(`select count(*)::int as "n" from "r228_rebuilds"`)) as Array<{ n: number }>)[0]!.n;
    await em.execute(`drop trigger "r228_count" on "organization_reach_governor"`);

    expect(during).toBe(0);
    expect(after).toBeGreaterThan(0);
    expect(await governorOf(other)).toBe(other);
  });

  it('puts a row written afterwards last', async () => {
    const org = await organization();
    const early = randomUUID();
    await em.execute(
      `insert into "organization_sales_rep_assignments" ("id","organization_id","admin_user_id","created_at","ordered_at") values (?, ?, ?, now(), ?)`,
      [randomUUID(), org, early, at(1)],
    );
    // As the merge and every fixture write it: without naming the column.
    const late = '00000000-0000-4000-8000-000000000001';
    await assign(org, late, at(1));

    expect(await ordered(org)).toEqual([early, late]);
  });
});
