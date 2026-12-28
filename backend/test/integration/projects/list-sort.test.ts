import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProjectListResponseSchema, type ProjectDetail, type QuoteRequestReadPort } from '@endora-commerce/contracts';
import {
  setupBackendServer,
  teardownBackendServer,
  type BackendServerHandle,
} from '../../helpers/test-server.js';
import { TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { seedCrmOrder, seedCrmOrganization, seedCrmSalesRep, setCrmSetting, submitCrmQuoteRequest } from '../../helpers/seed-crm.js';
import {
  callProjects,
  createProject,
  deleteProjects,
  PROJECTS_ADMIN,
  seedFullReachAdmin,
  setAutomaticValues,
  stageNamed,
  sweepValues,
  withTasksOff,
} from './helpers.js';

/**
 * `GET /projects?sort=value|deadline` (`contracts/admin-api.md` §2.1, the list
 * screen's sort): a keyset over a column that may be empty — the value, or the
 * current Stage's deadline — with the empty ones **last in both directions**,
 * ties broken by creation time and then id in the same direction. Paged two
 * at a time, so every boundary of the keyset is crossed: between equal keys,
 * from a key to an empty one, and between empty ones.
 */
describe('projects — list sorted by value and by deadline', () => {
  let h: BackendServerHandle;
  const marker = `Sort-${randomUUID().slice(0, 8)}`;
  const projects: ProjectDetail[] = [];
  /** Value and manual deadline of each Project, in creation order. */
  const plan: Array<{ value: string | null; deadline: string | null }> = [
    { value: '500.00', deadline: '2031-03-01' },
    { value: null, deadline: null },
    { value: '100.00', deadline: '2031-01-15' },
    { value: '500.00', deadline: null },
    { value: null, deadline: '2031-01-15' },
    { value: '2500.00', deadline: '2030-12-31' },
    { value: '100.00', deadline: '2031-03-01' },
  ];

  async function pages(query: string): Promise<{ ids: string[]; totals: number[] }> {
    const ids: string[] = [];
    const totals: number[] = [];
    let cursor: string | null = null;
    do {
      const response = await callProjects(
        h,
        'GET',
        `?q=${marker}&limit=2&${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      expect(response.statusCode, response.body).toBe(200);
      const page = ProjectListResponseSchema.parse(response.json());
      ids.push(...page.items.map((item) => item.id));
      totals.push(page.total);
      cursor = page.nextCursor;
    } while (cursor);
    return { ids, totals };
  }

  /** The order the database must produce: keyed rows by key, then empty ones; ties by creation. */
  function expected(key: 'value' | 'deadline', order: 'asc' | 'desc'): string[] {
    const sign = order === 'asc' ? 1 : -1;
    const keyOf = (index: number) =>
      key === 'value' ? (plan[index]!.value === null ? null : Number(plan[index]!.value)) : plan[index]!.deadline;
    const indexes = plan.map((_, index) => index);
    const keyed = indexes.filter((index) => keyOf(index) !== null);
    const empty = indexes.filter((index) => keyOf(index) === null);
    keyed.sort((a, b) => {
      const ka = keyOf(a)!;
      const kb = keyOf(b)!;
      if (ka < kb) return -sign;
      if (ka > kb) return sign;
      return sign * (a - b);
    });
    empty.sort((a, b) => sign * (a - b));
    return [...keyed, ...empty].map((index) => projects[index]!.id);
  }

  beforeAll(async () => {
    h = await setupBackendServer();
    await withTasksOff(async () => {
      for (const [index, row] of plan.entries()) {
        const project = await createProject(h, {
          title: `${marker} ${index}`,
          ...(row.value ? { value: { amount: row.value, currency: 'PLN' } } : {}),
          stages: [{ name: 'Only', color: '#64748b' }],
        });
        projects.push(project);
        // A Project's deadline is its current Stage's; an empty one is cleared by hand.
        const response = await callProjects(h, 'PATCH', `/${project.id}/stages/${stageNamed(project, 'Only')}`, {
          payload: row.deadline ? { deadlineOn: row.deadline } : { plannedDurationDays: 0 },
        });
        expect(response.statusCode, response.body).toBe(200);
        if (!row.deadline) {
          await h
            .em()
            .getConnection()
            .execute(`update "project_stages" set "deadline_on" = null where "project_id" = ?`, [project.id]);
        }
        // Distinct creation instants, in plan order, whatever the clock's resolution.
        await h
          .em()
          .getConnection()
          .execute(`update "projects" set "created_at" = ? where "id" = ?`, [
            new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
            project.id,
          ]);
      }
    });
  });

  afterAll(async () => {
    await deleteProjects(
      h,
      projects.map((p) => p.id),
    );
    await teardownBackendServer(h);
  });

  for (const key of ['value', 'deadline'] as const) {
    for (const order of ['asc', 'desc'] as const) {
      it(`sort=${key}&order=${order} — empty ${key}s last, ties by creation, every page continuing the last`, async () => {
        const { ids, totals } = await pages(`sort=${key}&order=${order}`);
        expect(ids).toEqual(expected(key, order));
        expect(new Set(totals)).toEqual(new Set([plan.length]));
      });
    }
  }

  it('a cursor issued for one sort is refused by another — 400', async () => {
    const first = await callProjects(h, 'GET', `?q=${marker}&limit=2&sort=value`);
    const cursor = ProjectListResponseSchema.parse(first.json()).nextCursor!;
    const response = await callProjects(h, 'GET', `?q=${marker}&limit=2&sort=deadline&cursor=${encodeURIComponent(cursor)}`);
    expect(response.statusCode, response.body).toBe(400);
  });
});

/**
 * `specs/223-project-value-and-parties/` FR-010, FR-014, research R-1 — sorted by the **value in
 * effect for the reader**. A value the reader may not be given sorts with the empty ones, so the
 * order a reader gets does not depend on amounts they may not see; the stored figures are set by
 * hand here, which is exactly what "whatever the hidden amounts are" varies.
 */
describe('projects — list sorted by the computed value (223)', () => {
  let h: BackendServerHandle;
  const marker = `Value-${randomUUID().slice(0, 8)}`;
  /** An Organization in somebody else's book: out of a representative's reach. */
  let elsewhereId: string | undefined;
  const elsewhere = async (): Promise<string> => (elsewhereId ??= await seedCrmOrganization(h.em().fork(), '223 elsewhere'));
  const ids: string[] = [];
  const quoteIds: string[] = [];
  const undo: Array<() => void> = [];
  /** In creation order: what each Project's stored figure comes from. */
  const plan = ['orders', 'quote', 'none', 'quote', 'orders'] as const;
  type Reader = { cookies: Record<string, string> };
  let noQuotes: Reader;
  let quotesOnly: Reader;
  let narrowed: Reader & { adminUserId: string };
  let rep: Reader;

  const sql = (query: string, params: unknown[] = []) => h.em().fork().getConnection().execute(query, params);

  /** The stored amounts, by plan index: the quotes' are the ones a reader may not see. */
  async function storeAmounts(amounts: Record<number, string>): Promise<void> {
    for (const [index, amount] of Object.entries(amounts)) {
      await sql(`update "projects" set "computed_amount" = ? where "id" = ?`, [amount, ids[Number(index)]]);
    }
  }

  async function pages(cookies: Record<string, string>, query: string): Promise<string[]> {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const response = await callProjects(h, 'GET', `?q=${marker}&limit=2&${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { cookies });
      expect(response.statusCode, response.body).toBe(200);
      const page = ProjectListResponseSchema.parse(response.json());
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor);
    return seen;
  }

  /** Keyed rows by amount, highest first, then every other row newest first. */
  function expected(amounts: Record<number, string>, given: (kind: (typeof plan)[number]) => boolean): string[] {
    const keyed = plan.map((kind, index) => index).filter((index) => plan[index] !== 'none' && given(plan[index]!));
    keyed.sort((a, b) => Number(amounts[b]) - Number(amounts[a]));
    const rest = plan.map((_, index) => index).filter((index) => !keyed.includes(index)).reverse();
    return [...keyed, ...rest].map((index) => ids[index]!);
  }

  const FIRST = { 0: '100.00', 1: '500.00', 3: '20.00', 4: '50.00' };
  const SWAPPED = { 0: '100.00', 1: '20.00', 3: '500.00', 4: '50.00' };

  /** Counts the questions to `quote_requests` while `body` runs. */
  async function countingQuoteReads<T>(body: () => Promise<T>): Promise<{ result: T; asked: string[]; amounts: number }> {
    const port = h.container.resolve<QuoteRequestReadPort>('quoteRequestReadPort');
    const findByIds = port.findByIds.bind(port);
    const amountsOf = port.amountsOf.bind(port);
    const asked: string[] = [];
    let amounts = 0;
    port.findByIds = async (requested, options) => {
      asked.push(...requested);
      return findByIds(requested, options);
    };
    port.amountsOf = async (requested) => {
      amounts += 1;
      return amountsOf(requested);
    };
    try {
      return { result: await body(), asked, amounts };
    } finally {
      port.findByIds = findByIds;
      port.amountsOf = amountsOf;
    }
  }

  beforeAll(async () => {
    h = await setupBackendServer();
    await setAutomaticValues(h, true);
    for (const [index, kind] of plan.entries()) {
      const project = await createProject(h, { title: `${marker} ${index}`, organizationIds: [TEST_ORGANIZATION_ID], visibility: 'everyone' });
      ids.push(project.id);
      if (kind !== 'none') {
        const recordId = kind === 'orders' ? (await seedCrmOrder(h.em())).id : (await submitCrmQuoteRequest(h)).id;
        if (kind === 'quote') quoteIds.push(recordId);
        const linked = await callProjects(h, 'POST', `/${project.id}/links`, { payload: { kind: kind === 'orders' ? 'order' : 'quote_request', recordId } });
        expect(linked.statusCode, linked.body).toBe(201);
      }
      await sql(`update "projects" set "created_at" = ? where "id" = ?`, [new Date(Date.UTC(2026, 1, 1, 0, 0, index)), project.id]);
    }
    await sweepValues(h);
    noQuotes = await seedFullReachAdmin(h, 'no-quotes', ['projects:read', 'orders:read']);
    quotesOnly = await seedFullReachAdmin(h, 'quotes-only', ['projects:read', 'rfqs:read']);
    narrowed = await seedFullReachAdmin(h, 'narrowed', ['projects:read', 'orders:read', 'rfqs:read']);
    const seeded = await seedCrmSalesRep(h.em().fork(), [TEST_ORGANIZATION_ID], ['projects:read', 'orders:read', 'rfqs:read']);
    rep = seeded;
    for (const each of [noQuotes, quotesOnly, narrowed, seeded] as Array<{ undo: () => void }>) undo.push(each.undo);
  });

  afterAll(async () => {
    await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
    await setAutomaticValues(h, false);
    for (const each of undo) each();
    await deleteProjects(h, ids);
    await teardownBackendServer(h);
  });

  it('a reader of every kind gets the computed values in order, empties last, across pages', async () => {
    await storeAmounts(FIRST);
    expect(await pages(PROJECTS_ADMIN, 'sort=value&order=desc')).toEqual(expected(FIRST, () => true));
  });

  it('a reader with rfqs:read alone gets the quotes’ values; orders are unavailable to them', async () => {
    await storeAmounts(SWAPPED);
    expect(await pages(quotesOnly.cookies, 'sort=value&order=desc')).toEqual(expected(SWAPPED, (kind) => kind === 'quote'));
  });

  describe('a reader who may not be given the quotes’ values gets one order whatever their amounts', () => {
    const readers: Array<{ case: string; reader: () => Reader; around: (body: () => Promise<void>) => Promise<void> }> = [
      { case: 'without rfqs:read or rfqs:handle', reader: () => noQuotes, around: (body) => body() },
      {
        case: 'of limited reach, the quotes just moved out of it',
        reader: () => rep,
        around: async (body) => {
          await sql(`update "quote_requests" set "organization_id" = ? where "id" = any(?::uuid[])`, [await elsewhere(), `{${quoteIds.join(',')}}`]);
          try {
            await body();
          } finally {
            await sql(`update "quote_requests" set "organization_id" = ? where "id" = any(?::uuid[])`, [TEST_ORGANIZATION_ID, `{${quoteIds.join(',')}}`]);
          }
        },
      },
      {
        case: 'from whom quote_requests.visibility hides them (own)',
        reader: () => narrowed,
        around: async (body) => {
          await setCrmSetting(h, 'quote_requests.visibility', 'own');
          try {
            await body();
          } finally {
            await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
          }
        },
      },
    ];

    it.each(readers)('$case', async ({ reader, around }) => {
      await around(async () => {
        const orders = expected(FIRST, (kind) => kind === 'orders');
        for (const amounts of [FIRST, SWAPPED]) {
          await storeAmounts(amounts);
          expect(await pages(reader().cookies, 'sort=value&order=desc')).toEqual(orders);
          expect(await pages(reader().cookies, 'sort=value&order=asc')).toEqual(
            [...orders.slice(0, 2).reverse(), ...orders.slice(2).reverse()],
          );
        }
      });
    });
  });

  it('under the default sort, the row whose quote is hidden says unavailable and nothing more', async () => {
    await storeAmounts(FIRST);
    await setCrmSetting(h, 'quote_requests.visibility', 'own');
    try {
      const response = await callProjects(h, 'GET', `?q=${marker}&limit=50`, { cookies: narrowed.cookies });
      expect(response.statusCode, response.body).toBe(200);
      const row = ProjectListResponseSchema.parse(response.json()).items.find((item) => item.id === ids[1]);
      expect({ value: row!.value, valueBasis: row!.valueBasis }).toEqual({
        value: null,
        valueBasis: { origin: 'computed', source: null, agreement: null, unavailable: true },
      });
    } finally {
      await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
    }
  });

  it('one request asks quote_requests about a quote once', async () => {
    await setCrmSetting(h, 'quote_requests.visibility', 'own');
    try {
      const { result, asked } = await countingQuoteReads(() => callProjects(h, 'GET', `?q=${marker}&limit=50&sort=value`, { cookies: narrowed.cookies }));
      expect(result.statusCode, result.body).toBe(200);
      expect([...asked].sort()).toEqual([...quoteIds].sort());
    } finally {
      await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
    }
  });

  it.each(['sort=value', 'sort=createdAt'])('an administrator of full reach under everyone costs no question to quote_requests (%s)', async (sort) => {
    const { result, asked, amounts } = await countingQuoteReads(() => callProjects(h, 'GET', `?q=${marker}&limit=50&${sort}`, { cookies: narrowed.cookies }));
    expect(result.statusCode, result.body).toBe(200);
    expect(ProjectListResponseSchema.parse(result.json()).items.find((item) => item.id === ids[1])!.valueBasis?.unavailable).toBe(false);
    expect({ asked, amounts }).toEqual({ asked: [], amounts: 0 });
  });

  it('a visibility setting that cannot be read fails the request', async () => {
    const settings = h.container.resolve<{ get: (...args: unknown[]) => Promise<unknown> }>('settingsReadPort');
    const get = settings.get.bind(settings);
    settings.get = async (...args: unknown[]) => {
      if (args[0] === 'quote_requests.visibility') throw new Error('settings: unavailable');
      return get(...args);
    };
    try {
      const response = await callProjects(h, 'GET', `?q=${marker}&limit=50`, { cookies: narrowed.cookies });
      expect(response.statusCode).toBe(500);
    } finally {
      settings.get = get;
    }
  });
});
