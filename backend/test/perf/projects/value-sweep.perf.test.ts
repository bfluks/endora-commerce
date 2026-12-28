// perf-weight: heavy — seeds 100 000 Projects, 300 000 quotes and 250 000 orders, then backfills, checks hourly three times and sorts 50 000 Projects by value; measured for the pull request of 223 PR-4, not yet timed on the CI runner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enterSystemScope } from '@endora-commerce/platform/kernel';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { seedCrmAdmin, seedCrmOrder, seedCrmSalesRep, setCrmSetting, submitCrmQuoteRequest } from '../../helpers/seed-crm.js';
import { cloneIdSql, cloneRows, deleteSeeded, seedProjects } from '../../helpers/project-value-perf-seed.js';
import { setAutomaticValues } from '../../integration/projects/helpers.js';

/**
 * `specs/223-project-value-and-parties/` T052, SC-002, SC-007 — the computed value at the scale of a
 * large shop, against the real tables and the owners' real read ports.
 *
 * 1. **The list sorted by value over 50 000 quote-based Projects**, under 5 s, for a reader of
 *    limited reach and, while `quote_requests.visibility` is `own`, for an administrator of full
 *    reach without `rfqs:see_all` who sees half of the quotes — both ask `quote_requests` about
 *    every quote the sort orders, in chunks of 1 000 (research R-1).
 * 2. **The sweep over 50 000 Projects and 500 000 links** (half of the Projects ten orders each,
 *    half ten quotes each): a backfill from nothing; one tick with 100 changes made during a
 *    backfill, which must store all 100; a full hourly check, which must end within 10 minutes;
 *    and the size of `projects` and its indexes after three full checks with autovacuum on, which
 *    must stay under twice the first size (research R-4).
 *
 * Tuning knobs (env): PERF_RUN; PERF_PROJECTS_VALUE_LARGE (50 000); PERF_PROJECTS_VALUE_LINKS_PER (10);
 * PERF_ITERATIONS (20, a quarter of it for the list); PERF_PROJECTS_VALUE_LARGE_P95_MS (5 000);
 * PERF_PROJECTS_VALUE_HOURLY_MS (600 000); PERF_PROJECTS_VALUE_TICK_MS (60 000).
 */

const shouldRun = process.env['PERF_RUN'] === 'true';
const large = Number(process.env['PERF_PROJECTS_VALUE_LARGE'] ?? '50000');
const linksPer = Number(process.env['PERF_PROJECTS_VALUE_LINKS_PER'] ?? '10');
const iterations = Number(process.env['PERF_ITERATIONS'] ?? '20');
const listBudget = Number(process.env['PERF_PROJECTS_VALUE_LARGE_P95_MS'] ?? '5000');
const hourlyBudget = Number(process.env['PERF_PROJECTS_VALUE_HOURLY_MS'] ?? '600000');
const tickBudget = Number(process.env['PERF_PROJECTS_VALUE_TICK_MS'] ?? '60000');

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
}

describe.skipIf(!shouldRun)('projects — the computed value at 50 000 Projects (223 T052)', () => {
  const LIST = { projects: 'PRJ-VSL-', quotes: 'QR-VSL-', seed: 'vsl' };
  const SWEEP = { projects: 'PRJ-VSS-', quotes: 'QR-VSS-', orders: 'ORD-VSS-', seed: 'vss' };
  let h: BackendServerHandle;
  let narrowed: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  let rep: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };

  const sql = async <T>(query: string, params: unknown[] = []): Promise<T[]> => (await h.em().getConnection().execute(query, params)) as T[];
  const service = () => h.container.resolve<{ pass(now?: Date): Promise<{ batches: number; stored: number; skipped: number; putOff: number }> }>('projectsValueService');
  const pass = (now: Date = new Date(Date.now() + 1000)) => enterSystemScope('test: projects value sweep', () => service().pass(now));
  const sweepCount = (where: string) =>
    sql<{ n: number }>(`select count(*)::int as "n" from "projects" where "number" like ? and ${where}`, [`${SWEEP.projects}%`]).then((rows) => rows[0]!.n);

  /** Passes until nothing of the sweep's set is left for `step`; answers the elapsed time and the passes. */
  async function passesUntil(left: () => Promise<number>, now?: () => Date): Promise<{ ms: number; passes: number }> {
    const started = performance.now();
    let passes = 0;
    while ((await left()) > 0) {
      await pass(now?.());
      passes += 1;
      if (passes > 1000) throw new Error('the sweep makes no progress');
    }
    return { ms: performance.now() - started, passes };
  }

  async function sizes(): Promise<{ table: number; indexes: number; dead: number }> {
    const [row] = await sql<{ table: string; indexes: string; dead: string }>(
      `select pg_table_size('projects')::text as "table", pg_indexes_size('projects')::text as "indexes",
              coalesce((select n_dead_tup from pg_stat_user_tables where relname = 'projects'), 0)::text as "dead"`,
    );
    return { table: Number(row!.table), indexes: Number(row!.indexes), dead: Number(row!.dead) };
  }

  beforeAll(async () => {
    h = await setupBackendServer();
    narrowed = await seedCrmAdmin(h.em(), 'perf-value-large', ['projects:read', 'orders:read', 'rfqs:read']);
    rep = await seedCrmSalesRep(h.em().fork(), [TEST_ORGANIZATION_ID], ['projects:read', 'orders:read', 'rfqs:read']);
    const quoteTemplate = (await submitCrmQuoteRequest(h)).id;
    const orderTemplate = (await seedCrmOrder(h.em())).id;
    const em = h.em().fork();
    const organizationSql = `'${TEST_ORGANIZATION_ID}'::uuid`;

    // 1. The list: one quote per Project, the figure stored and current.
    await seedProjects(em, { count: large, seed: `${LIST.seed}-p`, numberPrefix: LIST.projects, organizationSql });
    await cloneRows(em, {
      table: 'quote_requests',
      templateId: quoteTemplate,
      count: large,
      seed: `${LIST.seed}-q`,
      numberPrefix: LIST.quotes,
      overrides: { assigned_admin_user_id: `case when g % 2 = 0 then '${narrowed.adminUserId}'::uuid end` },
    });
    await sql(
      `insert into "project_links" ("project_id", "record_kind", "record_id", "organization_id")
       select ${cloneIdSql(`${LIST.seed}-p`)}, 'quote_request', ${cloneIdSql(`${LIST.seed}-q`)}, ? from generate_series(1, ?) g`,
      [TEST_ORGANIZATION_ID, large],
    );
    await sql(
      `update "projects" p set "computed_source" = 'quote', "computed_currency" = 'PLN', "computed_agreement" = 'none',
              "computed_amount" = (substring(p."number" from '\\d+$')::int * 10)::numeric,
              "computed_quote_request_id" = ${cloneIdSql(`${LIST.seed}-q`, `substring(p."number" from '\\d+$')::int`)},
              "computed_revision" = p."value_revision", "computed_at" = now()
        where p."number" like ?`,
      [`${LIST.projects}%`],
    );

    // 2. The sweep: half of the Projects ten orders each, half ten quotes each; nothing computed.
    const half = Math.floor(large / 2);
    await seedProjects(em, { count: large, seed: `${SWEEP.seed}-p`, numberPrefix: SWEEP.projects, organizationSql });
    await cloneRows(em, { table: 'orders', templateId: orderTemplate, count: half * linksPer, seed: `${SWEEP.seed}-o`, numberPrefix: SWEEP.orders });
    await cloneRows(em, { table: 'quote_requests', templateId: quoteTemplate, count: (large - half) * linksPer, seed: `${SWEEP.seed}-q`, numberPrefix: SWEEP.quotes });
    await sql(
      `insert into "project_links" ("project_id", "record_kind", "record_id", "organization_id")
       select ${cloneIdSql(`${SWEEP.seed}-p`)},
              case when g <= ? then 'order' else 'quote_request' end,
              case when g <= ? then ${cloneIdSql(`${SWEEP.seed}-o`, `((g - 1) * ${linksPer} + k)`)}
                   else ${cloneIdSql(`${SWEEP.seed}-q`, `((g - ${half} - 1) * ${linksPer} + k)`)} end,
              ?
         from generate_series(1, ?) g cross join generate_series(1, ?) k`,
      [half, half, TEST_ORGANIZATION_ID, large, linksPer],
    );
    // Every other Project of the platform settled, so a pass works on this set alone.
    await sql(
      `update "projects" set "computed_revision" = "value_revision", "computed_at" = now() + interval '1 day'
        where "number" not like ? and "merged_into_project_id" is null`,
      [`${SWEEP.projects}%`],
    );
    await sql(`analyze "projects", "project_links", "quote_requests", "quote_request_items", "orders"`);
    await setAutomaticValues(h, true);
  }, 3_600_000);

  afterAll(async () => {
    await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
    await setAutomaticValues(h, false);
    const em = h.em().fork();
    await deleteSeeded(em, { projects: LIST.projects, quotes: LIST.quotes });
    await deleteSeeded(em, { projects: SWEEP.projects, quotes: SWEEP.quotes, orders: SWEEP.orders });
    narrowed.undo();
    rep.undo();
    await teardownBackendServer(h);
  }, 3_600_000);

  it(`sorts ${large} quote-based Projects by value for a limited reader and, under own, an administrator seeing half: < ${listBudget} ms p95`, async () => {
    const list = `/api/v1/admin/projects?limit=50&sort=value&order=desc&q=${LIST.projects}`;
    const runs = Math.max(3, Math.floor(iterations / 4));
    const measure = async (cookies: Record<string, string>) => {
      const samples: number[] = [];
      for (let run = 0; run <= runs; run += 1) {
        const started = performance.now();
        const response = await h.app.inject({ method: 'GET', url: list, cookies });
        const elapsed = performance.now() - started;
        expect(response.statusCode, response.body.slice(0, 300)).toBe(200);
        if (run > 0) samples.push(elapsed);
      }
      return p95(samples);
    };
    const measured: Record<string, number> = { 'limited reach': await measure(rep.cookies) };
    await setCrmSetting(h, 'quote_requests.visibility', 'own');
    try {
      measured['own, full reach seeing half'] = await measure(narrowed.cookies);
    } finally {
      await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
    }
    // eslint-disable-next-line no-console -- the measurement is the output (T052).
    console.log(`[perf] projects by computed value, ${large} Projects: ` + Object.entries(measured).map(([k, v]) => `${k} p95 ${v.toFixed(0)} ms`).join('; '));
    for (const [name, value] of Object.entries(measured)) expect(value, name).toBeLessThan(listBudget);
  }, 3_600_000);

  it(`the sweep over ${large} Projects and ${large * linksPer} links: backfill, 100 changes in one tick, the hourly check, the table's growth`, async () => {
    const results: Record<string, string> = {};
    const due = () => sweepCount(`"computed_revision" <> "value_revision"`);

    const backfill = await passesUntil(due);
    results['backfill'] = `${(backfill.ms / 1000).toFixed(1)} s in ${backfill.passes} passes`;
    const first = await sizes();

    // A backfill again, and 100 changes made during it: touched Projects are taken first.
    await sql(`update "projects" set "computed_revision" = 0 where "number" like ?`, [`${SWEEP.projects}%`]);
    const changed = (await sql<{ id: string }>(`select "id" from "projects" where "number" like ? order by random() limit 100`, [`${SWEEP.projects}%`])).map((row) => row.id);
    await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = any(?::uuid[])`, [`{${changed.join(',')}}`]);
    const tickStarted = performance.now();
    await pass();
    const tickMs = performance.now() - tickStarted;
    const stored = (await sql<{ n: number }>(
      `select count(*)::int as "n" from "projects" where "id" = any(?::uuid[]) and "computed_revision" = "value_revision"`,
      [`{${changed.join(',')}}`],
    ))[0]!.n;
    results['one tick, 100 changes during a backfill'] = `${(tickMs / 1000).toFixed(1)} s, ${stored} of 100 stored`;
    await passesUntil(due);

    // Three full hourly checks.
    const hourly: number[] = [];
    for (let check = 0; check < 3; check += 1) {
      await sql(`update "projects" set "computed_at" = now() - interval '2 hours' where "number" like ?`, [`${SWEEP.projects}%`]);
      const run = await passesUntil(() => sweepCount(`"computed_at" < now() - interval '1 hour'`));
      hourly.push(run.ms);
    }
    results['hourly check'] = hourly.map((ms) => `${(ms / 1000).toFixed(1)} s`).join(', ');
    const after = await sizes();
    results['projects size'] =
      `table ${(first.table / 1e6).toFixed(1)} → ${(after.table / 1e6).toFixed(1)} MB, indexes ${(first.indexes / 1e6).toFixed(1)} → ${(after.indexes / 1e6).toFixed(1)} MB, dead rows ${first.dead} → ${after.dead}`;
    // eslint-disable-next-line no-console -- the measurement is the output (T052).
    console.log(`[perf] projects value sweep, ${large} Projects, ${large * linksPer} links: ` + Object.entries(results).map(([k, v]) => `${k}: ${v}`).join('; '));

    expect(stored).toBe(100);
    expect(tickMs).toBeLessThan(tickBudget);
    for (const ms of hourly) expect(ms).toBeLessThan(hourlyBudget);
    expect(after.table + after.indexes).toBeLessThan(2 * (first.table + first.indexes));
  }, 3_600_000);
});
