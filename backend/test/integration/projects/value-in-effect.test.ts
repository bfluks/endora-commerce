import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProjectAnalyticsValueResponseSchema, ProjectListResponseSchema, type ProjectReadPort } from '@endora-commerce/contracts';
import { withSystemScopeActingFor } from '@endora-commerce/platform/tenancy';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { seedCrmOrder, seedCrmOrganization, seedCrmSalesRep, setCrmSetting, submitCrmQuoteRequest } from '../../helpers/seed-crm.js';
import { withModuleOff } from '../../helpers/off-state.js';
import {
  valueInEffect,
  valueInEffectSql,
  type StoredValue,
  type ValueInEffect,
  type ValueReader,
} from '../../../../packages/modules/projects/src/backend/domain/value-in-effect.js';
import {
  callProjects,
  createProject,
  deleteProjects,
  getProject,
  seedFullReachAdmin,
  setAutomaticValues,
  sweepValues,
} from './helpers.js';

/**
 * `specs/223-project-value-and-parties/` FR-003, FR-007a, FR-010, FR-014, research R-1 — the value in
 * effect for one reader. One table runs the pure rule and its SQL twin over the same rows; then the
 * check on read is measured on live readers, **with no event delivered and no sweep run** after the
 * change: what a reader may not be given is unavailable at once, amount and currency alike.
 */
describe('projects — the value in effect for the reader (223 R-1)', () => {
  let h: BackendServerHandle;
  const created: string[] = [];
  const undo: Array<() => void> = [];

  const sql = async <T>(query: string, params: unknown[] = []): Promise<T[]> =>
    (await h.em().fork().getConnection().execute(query, params)) as T[];
  /** An Organization in somebody else's book: out of a representative's reach. */
  let elsewhereId: string | undefined;
  const elsewhere = async (): Promise<string> => (elsewhereId ??= await seedCrmOrganization(h.em().fork(), '223 elsewhere'));

  describe('the rule and its SQL twin', () => {
    const QUOTE = randomUUID();
    const base: StoredValue = {
      manualAmount: '10.00',
      manualCurrency: 'EUR',
      computedAmount: '250.00',
      computedCurrency: 'PLN',
      computedSource: 'orders',
      computedAgreement: null,
      computedQuoteRequestId: null,
      valueRevision: 3,
      computedRevision: 3,
      merged: false,
      overridden: false,
    };
    const fromQuote: StoredValue = { ...base, computedSource: 'quote', computedAgreement: 'partial', computedQuoteRequestId: QUOTE };
    const anybody: ValueReader = { automaticValues: true, mayReadOrders: true, mayReadQuotes: true, limitedReach: false, permittedQuoteIds: null };
    const unavailable: ValueInEffect = { amount: null, currency: null, state: 'unavailable', source: null, agreement: null };
    const none: ValueInEffect = { amount: null, currency: null, state: 'none', source: null, agreement: null };
    const orders: ValueInEffect = { amount: '250.00', currency: 'PLN', state: 'computed', source: 'orders', agreement: null };
    const quote: ValueInEffect = { amount: '250.00', currency: 'PLN', state: 'computed', source: 'quote', agreement: 'partial' };

    const cases: Array<{ case: string; stored: StoredValue; reader: ValueReader; expected: ValueInEffect }> = [
      { case: 'off: the manual value, whatever is stored', stored: fromQuote, reader: { ...anybody, automaticValues: false, mayReadQuotes: false }, expected: { amount: '10.00', currency: 'EUR', state: 'manual', source: null, agreement: null } },
      { case: 'off and no manual value', stored: { ...base, manualAmount: null, manualCurrency: null }, reader: { ...anybody, automaticValues: false }, expected: { amount: null, currency: null, state: 'manual', source: null, agreement: null } },
      { case: 'on, nothing to compute from', stored: { ...base, computedSource: null, computedAmount: null, computedCurrency: null }, reader: anybody, expected: none },
      { case: 'on, a merged project', stored: { ...base, merged: true }, reader: anybody, expected: none },
      { case: 'orders, a reader of orders', stored: base, reader: anybody, expected: orders },
      { case: 'orders, a reader without orders:read', stored: base, reader: { ...anybody, mayReadOrders: false }, expected: unavailable },
      { case: 'orders, limited reach, current', stored: base, reader: { ...anybody, limitedReach: true }, expected: orders },
      { case: 'orders, limited reach, awaiting its recalculation', stored: { ...base, valueRevision: 4 }, reader: { ...anybody, limitedReach: true }, expected: unavailable },
      { case: 'orders, full reach, awaiting its recalculation', stored: { ...base, valueRevision: 4 }, reader: anybody, expected: orders },
      { case: 'a quote, not checked', stored: fromQuote, reader: anybody, expected: quote },
      { case: 'a quote, a reader who may not read quotes', stored: fromQuote, reader: { ...anybody, mayReadQuotes: false }, expected: unavailable },
      { case: 'a quote the reader’s own read answered', stored: fromQuote, reader: { ...anybody, permittedQuoteIds: new Set([QUOTE]) }, expected: quote },
      { case: 'a quote the reader’s own read did not answer', stored: fromQuote, reader: { ...anybody, permittedQuoteIds: new Set([randomUUID()]) }, expected: unavailable },
      { case: 'a quote, checked, the stored figure names none', stored: { ...fromQuote, computedQuoteRequestId: null }, reader: { ...anybody, permittedQuoteIds: new Set([QUOTE]) }, expected: unavailable },
      { case: 'a quote, limited reach, answered but awaiting its recalculation', stored: { ...fromQuote, computedRevision: 2 }, reader: { ...anybody, limitedReach: true, permittedQuoteIds: new Set([QUOTE]) }, expected: unavailable },
      { case: 'on, overridden: the manual value, whatever is stored', stored: { ...fromQuote, overridden: true }, reader: anybody, expected: { amount: '10.00', currency: 'EUR', state: 'manual', source: null, agreement: null } },
      { case: 'on, overridden: the manual value also to a reader of neither kind, of limited reach', stored: { ...base, overridden: true, valueRevision: 4 }, reader: { ...anybody, mayReadOrders: false, mayReadQuotes: false, limitedReach: true, permittedQuoteIds: new Set() }, expected: { amount: '10.00', currency: 'EUR', state: 'manual', source: null, agreement: null } },
      { case: 'awaiting Quote Requests: a quote without an amount', stored: { ...fromQuote, computedAmount: null, computedCurrency: null, computedAgreement: null, computedQuoteRequestId: null }, reader: anybody, expected: unavailable },
    ];

    it.each(cases)('$case', async ({ stored, reader, expected }) => {
      expect(valueInEffect(stored, reader)).toEqual(expected);
      const twin = valueInEffectSql(reader);
      const [row] = await sql<{ amount: string | null; currency: string | null; state: string }>(
        `select (${twin.amount})::text as "amount", (${twin.currency})::text as "currency", ${twin.state} as "state"
           from (select ?::numeric(18,2) as "value_amount", ?::char(3) as "value_currency",
                        ?::numeric(18,2) as "computed_amount", ?::char(3) as "computed_currency", ?::text as "computed_source",
                        ?::text as "computed_agreement", ?::uuid as "computed_quote_request_id",
                        ?::int as "value_revision", ?::int as "computed_revision", ?::uuid as "merged_into_project_id",
                        ?::boolean as "value_overridden") p${twin.join}`,
        [
          stored.manualAmount,
          stored.manualCurrency,
          stored.computedAmount,
          stored.computedCurrency,
          stored.computedSource,
          stored.computedAgreement,
          stored.computedQuoteRequestId,
          stored.valueRevision,
          stored.computedRevision,
          stored.merged ? randomUUID() : null,
          stored.overridden,
          ...twin.params,
        ],
      );
      expect({ amount: row!.amount, currency: row!.currency, state: row!.state }).toEqual({
        amount: expected.amount,
        currency: expected.currency,
        state: expected.state,
      });
    });
  });

  async function project(title: string, organizationIds: string[] = [TEST_ORGANIZATION_ID]) {
    const made = await createProject(h, { title, organizationIds, visibility: 'everyone' });
    created.push(made.id);
    numbers.set(made.id, made.number);
    return made;
  }

  async function link(projectId: string, kind: 'order' | 'quote_request', recordId: string): Promise<string> {
    const response = await callProjects(h, 'POST', `/${projectId}/links`, { payload: { kind, recordId } });
    expect(response.statusCode, response.body).toBe(201);
    return (response.json() as { data: { id: string } }).data.id;
  }

  async function projectWithQuote(title: string) {
    const made = await project(title);
    const quote = await submitCrmQuoteRequest(h);
    await link(made.id, 'quote_request', quote.id);
    return { projectId: made.id, quoteId: quote.id };
  }

  const numbers = new Map<string, string>();

  /** What a reader is given of the value in the list — the summary every reading path shares. */
  async function valueAs(projectId: string, cookies: Record<string, string>) {
    const response = await callProjects(h, 'GET', `?q=${encodeURIComponent(numbers.get(projectId)!)}`, { cookies });
    expect(response.statusCode, response.body).toBe(200);
    const item = ProjectListResponseSchema.parse(response.json()).items.find((each) => each.id === projectId);
    expect(item, 'the reader sees the project').toBeDefined();
    return { value: item!.value, unavailable: item!.valueBasis?.unavailable, source: item!.valueBasis?.source ?? null };
  }

  const UNAVAILABLE = { value: null, unavailable: true, source: null };
  const FROM_QUOTE = { value: { amount: '84.00', currency: 'PLN' }, unavailable: false, source: 'quote' };

  beforeAll(async () => {
    h = await setupBackendServer();
    await setAutomaticValues(h, true);
  });

  afterAll(async () => {
    await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
    await setAutomaticValues(h, false);
    for (const each of undo) each();
    await deleteProjects(h, created);
    await teardownBackendServer(h);
  });

  describe('a reader of limited reach, with no event delivered and no sweep run', () => {
    let rep: { cookies: { b2b_session: string } };

    beforeAll(async () => {
      const seeded = await seedCrmSalesRep(h.em().fork(), [TEST_ORGANIZATION_ID], ['projects:read', 'orders:read', 'rfqs:read']);
      undo.push(seeded.undo);
      rep = seeded;
    });

    it('is given a quote it may read', async () => {
      const { projectId } = await projectWithQuote('A permitted quote');
      await sweepValues(h);
      expect(await valueAs(projectId, rep.cookies)).toEqual(FROM_QUOTE);
    });

    it.each([
      { case: 'a quote moved out of reach', during: (move: () => Promise<void>) => move() },
      { case: 'a quote moved while Projects was off', during: (move: () => Promise<void>) => withModuleOff('projects', 'deactivated', move) },
    ])('loses at once $case', async ({ during }) => {
      const { projectId, quoteId } = await projectWithQuote('A quote that moves');
      await sweepValues(h);
      expect(await valueAs(projectId, rep.cookies)).toEqual(FROM_QUOTE);
      await during(async () => {
        await sql(`update "quote_requests" set "organization_id" = ? where "id" = ?`, [await elsewhere(), quoteId]);
      });
      expect(await valueAs(projectId, rep.cookies)).toEqual(UNAVAILABLE);
    });

    it('loses at once a quote moved to another Organization the reader still reaches (FR-007a)', async () => {
      const alsoReached = await seedCrmOrganization(h.em().fork(), '223 also reached');
      const wide = await seedCrmSalesRep(h.em().fork(), [TEST_ORGANIZATION_ID, alsoReached], ['projects:read', 'orders:read', 'rfqs:read']);
      undo.push(wide.undo);
      const { projectId, quoteId } = await projectWithQuote('A quote that moves within reach');
      await sweepValues(h);
      expect(await valueAs(projectId, wide.cookies)).toEqual(FROM_QUOTE);
      await sql(`update "quote_requests" set "organization_id" = ? where "id" = ?`, [alsoReached, quoteId]);
      expect(await valueAs(projectId, wide.cookies)).toEqual(UNAVAILABLE);
    });

    it('loses at once a sum of orders whose order was unlinked and whose Organization left the project', async () => {
      const leaving = await seedCrmOrganization(h.em().fork(), '223 leaving');
      const made = await project('Two Organizations', [TEST_ORGANIZATION_ID, leaving]);
      const order = await seedCrmOrder(h.em(), { organizationId: leaving });
      const linkId = await link(made.id, 'order', order.id);
      await sweepValues(h);
      expect((await callProjects(h, 'DELETE', `/${made.id}/links/${linkId}`)).statusCode).toBe(204);
      const current = await getProject(h, made.id);
      const narrowed = await callProjects(h, 'PUT', `/${made.id}/organizations`, {
        payload: { organizationIds: [TEST_ORGANIZATION_ID], configurationVersion: current.configurationVersion },
      });
      expect(narrowed.statusCode, narrowed.body).toBe(200);
      // The stored figure still holds the order's sum: nothing has computed it again.
      const [stored] = await sql<{ computed_amount: string | null }>(`select "computed_amount"::text from "projects" where "id" = ?`, [made.id]);
      expect(stored!.computed_amount).toBe('100.00');
      expect(await valueAs(made.id, rep.cookies)).toEqual(UNAVAILABLE);
    });
  });

  describe('a reader of full reach who may read quotes, while Quote Requests is off and no sweep has run', () => {
    let reader: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
    let projectId = '';
    /** The one day the project was created on: the range of analytics holds it alone. */
    const DAY = '2008-07-13';
    type Read = { amount: string | null; currency: string | null; unavailable: boolean | undefined };
    const fromValue = (value: { amount: string; currency: string } | null, unavailable: boolean | undefined): Read => ({
      amount: value?.amount ?? null,
      currency: value?.currency ?? null,
      unavailable,
    });

    beforeAll(async () => {
      reader = await seedFullReachAdmin(h, 'quotes-off', ['projects:read', 'projects:analytics', 'orders:read', 'rfqs:read']);
      undo.push(reader.undo);
      ({ projectId } = await projectWithQuote('Valued by a quote, Quote Requests then off'));
      await sql(`update "projects" set "created_at" = ? where "id" = ?`, [new Date(`${DAY}T12:00:00Z`), projectId]);
      await sweepValues(h);
      expect(await valueAs(projectId, reader.cookies)).toEqual(FROM_QUOTE);
    });

    it.each<{ surface: string; read: () => Promise<Read> }>([
      {
        surface: 'the list',
        read: async () => {
          const listed = await valueAs(projectId, reader.cookies);
          return fromValue(listed.value, listed.unavailable);
        },
      },
      {
        surface: 'the project',
        read: async () => {
          const detail = await getProject(h, projectId, reader.cookies);
          return fromValue(detail.value, detail.valueBasis?.unavailable);
        },
      },
      {
        surface: 'analytics',
        read: async () => {
          const response = await callProjects(h, 'GET', `/analytics/value?from=${DAY}&to=${DAY}`, { cookies: reader.cookies });
          expect(response.statusCode, response.body).toBe(200);
          const answer = ProjectAnalyticsValueResponseSchema.parse(response.json());
          return fromValue(answer.data.average[0] ?? null, answer.excluded.valueUnavailable === 1);
        },
      },
      {
        surface: 'the read port',
        read: async () => {
          const record = await withSystemScopeActingFor(reader.adminUserId, '223: a reader while Quote Requests is off', () =>
            h.container.resolve<ProjectReadPort>('projectReadPort').findById(projectId),
          );
          return {
            amount: record?.valueAmount ?? null,
            currency: record?.valueCurrency ?? null,
            unavailable: record?.valueBasis?.unavailable,
          };
        },
      },
    ])('$surface gives it unavailable, with no amount and no currency', async ({ read }) => {
      expect(await withModuleOff('quote_requests', 'deactivated', read)).toEqual({ amount: null, currency: null, unavailable: true });
    });
  });

  describe('an administrator of full reach without rfqs:see_all, while quote_requests.visibility is own', () => {
    let reader: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };

    beforeAll(async () => {
      reader = await seedFullReachAdmin(h, 'full-reach', ['projects:read', 'orders:read', 'rfqs:read']);
      undo.push(reader.undo);
      await setCrmSetting(h, 'quote_requests.visibility', 'own');
    });

    afterAll(async () => {
      await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
    });

    it('is given a value from a quote only while the quote is theirs to see', async () => {
      const { projectId, quoteId } = await projectWithQuote('A quote hidden, then assigned');
      await sweepValues(h);
      expect(await valueAs(projectId, reader.cookies)).toEqual(UNAVAILABLE);
      await sql(`update "quote_requests" set "assigned_admin_user_id" = ? where "id" = ?`, [reader.adminUserId, quoteId]);
      expect(await valueAs(projectId, reader.cookies)).toEqual(FROM_QUOTE);
      const somebodyElse = await seedFullReachAdmin(h, 'assignee', ['rfqs:handle']);
      undo.push(somebodyElse.undo);
      await sql(`update "quote_requests" set "assigned_admin_user_id" = ? where "id" = ?`, [somebodyElse.adminUserId, quoteId]);
      expect(await valueAs(projectId, reader.cookies)).toEqual(UNAVAILABLE);
    });

    it('is given a sum of orders', async () => {
      const made = await project('From orders');
      await link(made.id, 'order', (await seedCrmOrder(h.em())).id);
      await sweepValues(h);
      expect(await valueAs(made.id, reader.cookies)).toEqual({ value: { amount: '100.00', currency: 'PLN' }, unavailable: false, source: 'orders' });
    });
  });
});
