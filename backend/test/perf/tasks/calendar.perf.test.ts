// perf-weight: fast — about 10 s locally (2026-12-30: seeding 20 000 Tasks, then 2 × 21 calendar reads and two plans); not yet timed on the CI runner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TaskCalendarResponseSchema } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ADMIN_ID } from '../../helpers/test-actors.js';
import { seedCrmAdmin } from '../../helpers/seed-crm.js';
import { tapStatements, type TappedStatement } from '../../helpers/statement-tap.js';

/**
 * `specs/226-department-tasks/` T222 (research R14, SC-006) — the calendar's
 * read among 20 000 Tasks: a week and a month through the real HTTP route, and
 * the plan of the statement that selects the range, which must use the index
 * on `due_on` the PR 4b migration adds. Without it the range is a scan of the
 * whole table, or of the `(status, due_on)` index across every status.
 *
 * The Tasks are spread over three years of due days, a third with a due time,
 * across the four statuses, each with an assignee; the viewer holds
 * `tasks:read` only, so the visibility pre-filter is part of every read.
 *
 * Tuning knobs (env):
 *   PERF_RUN                       — set to 'true' to run; otherwise skipped.
 *   PERF_TASKS_CALENDAR_TASKS      — Tasks seeded (default 20 000)
 *   PERF_ITERATIONS                — reads measured per range (default 20)
 *   PERF_TASKS_CALENDAR_P95_MS     — p95 budget (default 2 000, SC-006's)
 *
 * What the numbers looked like when this landed is in the T222 line of
 * `specs/226-department-tasks/tasks.md`.
 */

const shouldRun = process.env['PERF_RUN'] === 'true';
const taskCount = Number(process.env['PERF_TASKS_CALENDAR_TASKS'] ?? '20000');
const iterations = Number(process.env['PERF_ITERATIONS'] ?? '20');
const p95Budget = Number(process.env['PERF_TASKS_CALENDAR_P95_MS'] ?? '2000');
const INDEX = 'tasks_due_on_index';

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
}

/** Every relation name and index name a JSON plan's nodes carry. */
function planNames(node: Record<string, unknown>, names: Set<string> = new Set()): Set<string> {
  for (const key of ['Index Name', 'Relation Name', 'Node Type']) {
    const value = node[key];
    if (typeof value === 'string') names.add(`${key}: ${value}`);
  }
  for (const child of (node['Plans'] as Array<Record<string, unknown>> | undefined) ?? []) planNames(child, names);
  return names;
}

describe.skipIf(!shouldRun)('tasks — the calendar among 20 000 Tasks (226 T222)', () => {
  let h: BackendServerHandle;
  let viewer: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };

  beforeAll(async () => {
    h = await setupBackendServer();
    viewer = await seedCrmAdmin(h.em(), 'perf-calendar-viewer', ['tasks:read']);
    const connection = h.em().getConnection();
    await connection.execute(
      `insert into "tasks" ("id", "number", "title", "created_by_admin_user_id", "status", "due_on", "due_at",
                            "published_at", "created_at", "updated_at")
       select gen_random_uuid(), 'TSK-PERFCAL-' || lpad(g::text, 6, '0'), 'Calendar perf task ' || g, ?,
              (array['todo', 'in_progress', 'done', 'cancelled'])[1 + g % 4],
              current_date - 550 + (g % 1100),
              case when g % 3 = 0 then (current_date - 550 + (g % 1100))::timestamp + interval '9 hours' else null end,
              now(), now(), now()
         from generate_series(1, ?) g`,
      [TEST_ADMIN_ID, taskCount],
    );
    await connection.execute(
      `insert into "task_assignees" ("task_id", "admin_user_id")
       select t."id", ? from "tasks" t where t."number" like 'TSK-PERFCAL-%'`,
      [viewer.adminUserId],
    );
    await connection.execute(`analyze "tasks"`);
    await connection.execute(`analyze "task_assignees"`);
  }, 600_000);

  afterAll(async () => {
    await h.em().getConnection().execute(`delete from "tasks" where "number" like 'TSK-PERFCAL-%'`);
    viewer.undo();
    await teardownBackendServer(h);
  }, 600_000);

  /** p95 of `GET /tasks/calendar?view=…` (the server's own week or month), and the statement that selected the range. */
  async function measure(view: 'week' | 'month'): Promise<{ p95: number; range: TappedStatement }> {
    const samples: number[] = [];
    let range: TappedStatement | null = null;
    for (let run = 0; run <= iterations; run += 1) {
      const untap = tapStatements(h.em(), (statement) => {
        if (/order by t\."due_on" asc/.test(statement.sql)) range = statement;
      });
      const started = performance.now();
      const response = await h.app.inject({ method: 'GET', url: `/api/v1/admin/tasks/calendar?view=${view}`, cookies: viewer.cookies });
      const elapsed = performance.now() - started;
      untap();
      expect(response.statusCode, response.body).toBe(200);
      expect(TaskCalendarResponseSchema.parse(response.json()).data.items.length).toBeGreaterThan(0);
      // The first read warms the process and is not counted.
      if (run > 0) samples.push(elapsed);
    }
    expect(range, 'the range statement was not seen').not.toBeNull();
    return { p95: p95(samples), range: range! };
  }

  async function plan(statement: TappedStatement): Promise<Set<string>> {
    const rows = (await h.em().getConnection().execute(`explain (format json) ${statement.text}`)) as Array<{
      'QUERY PLAN': Array<{ Plan: Record<string, unknown> }>;
    }>;
    return planNames(rows[0]!['QUERY PLAN'][0]!.Plan);
  }

  it(`a week and a month: < ${p95Budget} ms p95, and the range is read through ${INDEX}`, async () => {
    const week = await measure('week');
    const month = await measure('month');
    const weekPlan = await plan(week.range);
    const monthPlan = await plan(month.range);
    // eslint-disable-next-line no-console -- the measurement is the output (T222).
    console.log(
      `[perf] tasks calendar, ${taskCount} Tasks over 1 100 days: week p95 ${week.p95.toFixed(0)} ms; ` +
        `month p95 ${month.p95.toFixed(0)} ms; week plan ${[...weekPlan].join(', ')}; month plan ${[...monthPlan].join(', ')}`,
    );
    expect(weekPlan.has(`Index Name: ${INDEX}`), [...weekPlan].join(', ')).toBe(true);
    expect(monthPlan.has(`Index Name: ${INDEX}`), [...monthPlan].join(', ')).toBe(true);
    expect(week.p95).toBeLessThan(p95Budget);
    expect(month.p95).toBeLessThan(p95Budget);
  }, 600_000);
});
