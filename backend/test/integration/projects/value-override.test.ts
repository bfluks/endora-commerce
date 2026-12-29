import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ProjectAnalyticsValueResponseSchema,
  ProjectDetailResponseSchema,
  ProjectLinkListResponseSchema,
  ProjectListResponseSchema,
  type CreateProjectBody,
  type ProjectCommandPort,
  type ProjectDetail,
  type ProjectReadPort,
} from '@endora-commerce/contracts';
import { withSystemScopeActingFor } from '@endora-commerce/platform/tenancy';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ADMIN_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { seedCrmOrder, setCrmSetting, submitCrmQuoteRequest } from '../../helpers/seed-crm.js';
import { withModuleOff } from '../../helpers/off-state.js';
import {
  PROJECTS_ADMIN,
  callProjects,
  closeProject,
  createProject,
  deleteProjects,
  dictionaryIds,
  getProject,
  seedFullReachAdmin,
  setAutomaticValues,
  sweepValues,
} from './helpers.js';

/**
 * `specs/223-project-value-and-parties/` FR-019 – FR-024, contracts/admin-api.md §4 — the override by
 * hand. An override is an explicit choice (`valueOverride`); `value` alone changes the manual value
 * only; clearing it ends an override whatever the setting. The answer carries the value in effect for
 * the writer, and a writer who may not be given the computed value gets none of it.
 */
describe('projects — the override by hand (223 FR-019 – FR-024)', () => {
  let h: BackendServerHandle;
  const created: string[] = [];
  const undo: Array<() => void> = [];

  const sql = async <T>(query: string, params: unknown[] = []): Promise<T[]> =>
    (await h.em().fork().getConnection().execute(query, params)) as T[];
  const stored = async (projectId: string) =>
    (await sql<{ value_amount: string | null; value_currency: string | null; value_overridden: boolean; version: number }>(
      `select "value_amount"::text as "value_amount", "value_currency", "value_overridden", "version" from "projects" where "id" = ?`,
      [projectId],
    ))[0]!;

  const MANUAL = { amount: '500.00', currency: 'EUR' };
  const OTHER = { amount: '70.00', currency: 'PLN' };
  /** The order every case links: its net amount is the computed value. */
  const COMPUTED = { amount: '100.00', currency: 'PLN' };

  /** A project valued by one linked order, with a manual value, swept: automatic, or overridden. */
  async function valued(title: string, overridden: boolean, cookies?: Record<string, string>): Promise<ProjectDetail> {
    const made = await createProject(h, { title, organizationIds: [TEST_ORGANIZATION_ID], visibility: 'everyone', value: MANUAL }, cookies);
    created.push(made.id);
    const linked = await callProjects(h, 'POST', `/${made.id}/links`, { payload: { kind: 'order', recordId: (await seedCrmOrder(h.em())).id } });
    expect(linked.statusCode, linked.body).toBe(201);
    if (overridden) await sql(`update "projects" set "value_overridden" = true where "id" = ?`, [made.id]);
    await sweepValues(h);
    return getProject(h, made.id);
  }

  const patch = (project: ProjectDetail, body: Record<string, unknown>, cookies?: Record<string, string>) =>
    callProjects(h, 'PATCH', `/${project.id}`, { payload: { ...body, version: project.version }, ...(cookies ? { cookies } : {}) });

  /** What a write answered of the value, and what the project now stores. */
  async function outcome(response: Awaited<ReturnType<typeof patch>>, projectId: string) {
    expect(response.statusCode, response.body).toBeLessThan(300);
    const answer = ProjectDetailResponseSchema.parse(response.json()).data;
    const row = await stored(projectId);
    return {
      value: answer.value,
      origin: answer.valueBasis?.origin,
      manual: answer.valueDetail?.manual ?? null,
      overridden: row.value_overridden,
    };
  }

  const AUTOMATIC = (manual: { amount: string; currency: string } | null) => ({ value: COMPUTED, origin: 'computed', manual, overridden: false });
  const OVERRIDDEN = (manual: { amount: string; currency: string }) => ({ value: manual, origin: 'manual', manual, overridden: true });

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

  describe('the table of admin-api.md §4, on PATCH, automatic values on', () => {
    it.each([
      { case: '`value` only on an automatic project: kept, not in effect', overridden: false, body: { value: OTHER }, expected: AUTOMATIC(OTHER) },
      { case: '`value` only on an overridden project: in effect', overridden: true, body: { value: OTHER }, expected: OVERRIDDEN(OTHER) },
      { case: 'valueOverride: true with an amount given', overridden: false, body: { valueOverride: true, value: OTHER }, expected: OVERRIDDEN(OTHER) },
      { case: 'valueOverride: true with the amount stored', overridden: false, body: { valueOverride: true }, expected: OVERRIDDEN(MANUAL) },
      { case: 'valueOverride: false: automatic, the amount kept', overridden: true, body: { valueOverride: false }, expected: AUTOMATIC(MANUAL) },
      { case: '`value: null` on an overridden project: automatic, no manual value', overridden: true, body: { value: null }, expected: AUTOMATIC(null) },
    ])('$case', async ({ overridden, body, expected }) => {
      const project = await valued('Override table', overridden);
      expect(await outcome(await patch(project, body), project.id)).toEqual(expected);
    });

    it.each([
      { case: 'nothing given or stored', manual: null, body: { valueOverride: true } },
      { case: 'the amount cleared in the same request', manual: MANUAL, body: { valueOverride: true, value: null } },
    ])('valueOverride: true with $case is refused 422 PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT and writes nothing', async ({ manual, body }) => {
      const made = await createProject(h, { title: 'No amount', organizationIds: [TEST_ORGANIZATION_ID], visibility: 'everyone', ...(manual ? { value: manual } : {}) });
      created.push(made.id);
      const before = await stored(made.id);
      const response = await patch(made, body);
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ error: { code: 'PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT' } });
      expect(await stored(made.id)).toEqual(before);
    });
  });

  describe('on create', () => {
    const body = (extra: Partial<CreateProjectBody>): CreateProjectBody => ({
      title: 'Created',
      organizationIds: [TEST_ORGANIZATION_ID],
      stages: [{ name: 'Design', color: '#3b82f6' }],
      ...extra,
    });
    const port = () => h.container.resolve<ProjectCommandPort>('projectCommandPort');

    it.each([
      { case: 'automatic unless chosen', extra: { value: MANUAL }, overridden: false },
      { case: 'overridden when chosen with an amount', extra: { value: MANUAL, valueOverride: true }, overridden: true },
    ])('on the route and on the port: $case', async ({ extra, overridden }) => {
      const routed = await createProject(h, body(extra));
      const ported = await withSystemScopeActingFor(TEST_ADMIN_ID, '223: create through the port', () => port().create(body(extra)));
      created.push(routed.id, ported.id);
      expect({ route: (await stored(routed.id)).value_overridden, port: (await stored(ported.id)).value_overridden }).toEqual({
        route: overridden,
        port: overridden,
      });
      expect(routed.valueBasis?.origin).toBe(overridden ? 'manual' : 'computed');
    });

    it('refuses valueOverride: true without an amount, on the route and on the port, and creates nothing', async () => {
      const marker = `No amount ${Date.now()}`;
      const response = await callProjects(h, 'POST', '', { payload: body({ title: marker, valueOverride: true }) });
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ error: { code: 'PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT' } });
      await expect(
        withSystemScopeActingFor(TEST_ADMIN_ID, '223: create through the port', () => port().create(body({ title: marker, valueOverride: true }))),
      ).rejects.toMatchObject({ statusCode: 422, code: 'PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT' });
      expect(await sql(`select 1 from "projects" where "title" = ?`, [marker])).toEqual([]);
    });
  });

  it('a closed project is overridden and returned to automatic as an open one is', async () => {
    const project = await valued('Closed, then overridden', false);
    const lossReasons = await dictionaryIds(h, 'project_loss_reasons');
    const closed = await closeProject(h, project.id, { outcome: 'lost', lossReasonId: Object.values(lossReasons)[0], version: project.version });
    expect(closed.statusCode, closed.body).toBe(200);
    const current = await getProject(h, project.id);
    expect(await outcome(await patch(current, { valueOverride: true }), project.id)).toEqual(OVERRIDDEN(MANUAL));
  });

  it('a stale version is refused 409 PROJECT_CHANGED and the choice is not written', async () => {
    const project = await valued('Stale', false);
    const response = await callProjects(h, 'PATCH', `/${project.id}`, { payload: { valueOverride: true, version: project.version + 1 } });
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'PROJECT_CHANGED' } });
    expect((await stored(project.id)).value_overridden).toBe(false);
  });

  it('a caller who may view but not edit can neither override nor return (403)', async () => {
    const viewer = await seedFullReachAdmin(h, 'override-viewer', ['projects:read', 'orders:read']);
    undo.push(viewer.undo);
    const project = await valued('Viewed only', true);
    for (const valueOverride of [true, false]) {
      const response = await patch(project, { valueOverride }, viewer.cookies);
      expect(response.statusCode, response.body).toBe(403);
    }
    expect((await stored(project.id)).value_overridden).toBe(true);
  });

  describe('while automatic values are off', () => {
    beforeAll(async () => {
      await setAutomaticValues(h, false);
    });

    afterAll(async () => {
      await setAutomaticValues(h, true);
    });

    it.each([true, false])('valueOverride: %s is refused 422 PROJECT_AUTOMATIC_VALUES_OFF and writes nothing', async (valueOverride) => {
      const project = await valued('Off: named', !valueOverride);
      const before = await stored(project.id);
      const response = await patch(project, { valueOverride, value: OTHER });
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ error: { code: 'PROJECT_AUTOMATIC_VALUES_OFF' } });
      expect(await stored(project.id)).toEqual(before);
    });

    it('refuses it on create too', async () => {
      const response = await callProjects(h, 'POST', '', {
        payload: { title: 'Off: create', organizationIds: [], stages: [{ name: 'Design', color: '#3b82f6' }], value: MANUAL, valueOverride: true },
      });
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ error: { code: 'PROJECT_AUTOMATIC_VALUES_OFF' } });
    });

    it('`value: null` still ends an override', async () => {
      const project = await valued('Off: cleared', true);
      const response = await patch(project, { value: null });
      expect(response.statusCode, response.body).toBe(200);
      expect(await stored(project.id)).toMatchObject({ value_amount: null, value_overridden: false });
    });

    it('an override is kept while off, and holds again when automatic values are back on', async () => {
      const project = await valued('Off, then on again', true);
      const patched = await patch(project, { value: OTHER });
      expect(patched.statusCode, patched.body).toBe(200);
      expect((await stored(project.id)).value_overridden).toBe(true);
      await setAutomaticValues(h, true);
      try {
        const detail = await getProject(h, project.id);
        expect({ value: detail.value, origin: detail.valueBasis?.origin }).toEqual({ value: OTHER, origin: 'manual' });
      } finally {
        await setAutomaticValues(h, false);
      }
    });
  });

  describe('a computed value the writer or the reader may not be given', () => {
    const UNAVAILABLE = { value: null, source: null, agreement: null, unavailable: true, leftOut: [] };
    let hiddenFrom: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
    let noQuotes: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };

    /** A project valued by one quote (84.00 PLN) and overridden by hand. */
    async function overriddenOverQuote(title: string) {
      const made = await createProject(h, { title, organizationIds: [TEST_ORGANIZATION_ID], visibility: 'everyone', value: MANUAL, valueOverride: true });
      created.push(made.id);
      const linked = await callProjects(h, 'POST', `/${made.id}/links`, { payload: { kind: 'quote_request', recordId: (await submitCrmQuoteRequest(h)).id } });
      expect(linked.statusCode, linked.body).toBe(201);
      await sweepValues(h);
      return getProject(h, made.id);
    }

    beforeAll(async () => {
      hiddenFrom = await seedFullReachAdmin(h, 'override-hidden', ['projects:read', 'projects:write', 'orders:read', 'rfqs:read']);
      noQuotes = await seedFullReachAdmin(h, 'override-no-quotes', ['projects:read', 'projects:write', 'orders:read']);
      undo.push(hiddenFrom.undo, noQuotes.undo);
      await setCrmSetting(h, 'quote_requests.visibility', 'own');
    });

    afterAll(async () => {
      await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
    });

    it('an overridden project shows its manual value to a reader from whom the quote is hidden; the computed one is unavailable and no link counts', async () => {
      const project = await overriddenOverQuote('Overridden over a hidden quote');
      const detail = await getProject(h, project.id, hiddenFrom.cookies);
      expect({ value: detail.value, origin: detail.valueBasis?.origin, computed: detail.valueDetail?.computed }).toEqual({
        value: MANUAL,
        origin: 'manual',
        computed: UNAVAILABLE,
      });
      const links = await callProjects(h, 'GET', `/${project.id}/links`, { cookies: hiddenFrom.cookies });
      expect(links.statusCode, links.body).toBe(200);
      expect(ProjectLinkListResponseSchema.parse(links.json()).data.filter((link) => link.counted !== undefined)).toEqual([]);
    });

    it.each([
      { case: 'who may not read quotes', writer: () => noQuotes },
      { case: 'from whom the quote is hidden', writer: () => hiddenFrom },
    ])('a writer $case returns the project to automatic and is answered no computed amount or currency', async ({ writer }) => {
      const project = await overriddenOverQuote('Returned to automatic by a writer who may not see the source');
      const response = await patch(project, { valueOverride: false }, writer().cookies);
      expect(response.statusCode, response.body).toBe(200);
      const answer = ProjectDetailResponseSchema.parse(response.json()).data;
      expect({ value: answer.value, basis: answer.valueBasis, computed: answer.valueDetail?.computed }).toEqual({
        value: null,
        basis: { origin: 'computed', source: null, agreement: null, unavailable: true },
        computed: UNAVAILABLE,
      });
      expect(response.body).not.toContain('84.00');
      expect((await stored(project.id)).value_overridden).toBe(false);
    });
  });

  /**
   * FR-021 — the value in effect is the manual one on an overridden project wherever values are read
   * many at a time: the list's sort by value (the SQL twin of the value in effect), its rows and
   * `projectReadPort` (the value in effect computed per row), and the analytics figures (the SQL twin
   * again). The four projects order one way by the value in effect, another by the manual values and
   * a third by the computed ones, so a read that ignores the override, either way, is seen.
   */
  describe('read many at a time, overridden among automatic', () => {
    const marker = `Override order ${Date.now()}`;
    /** The one day the four were created on: analytics over it reads them alone. */
    const DAY = '2009-03-17';
    // Computed: each linked order counts at its net goods amount, 100.00 PLN.
    const plan = [
      { manual: '10.00', orders: 4, overridden: true, inEffect: '10.00' },
      { manual: '3000.00', orders: 1, overridden: false, inEffect: '100.00' },
      { manual: '50.00', orders: 2, overridden: false, inEffect: '200.00' },
      { manual: '1000.00', orders: 3, overridden: true, inEffect: '1000.00' },
    ];
    const ids: string[] = [];
    const inEffect = (id: string): string => plan[ids.indexOf(id)]!.inEffect;

    beforeAll(async () => {
      for (const [index, row] of plan.entries()) {
        const made = await createProject(h, {
          title: `${marker} ${index}`,
          organizationIds: [TEST_ORGANIZATION_ID],
          visibility: 'everyone',
          value: { amount: row.manual, currency: 'PLN' },
          ...(row.overridden ? { valueOverride: true } : {}),
        });
        created.push(made.id);
        ids.push(made.id);
        for (let order = 0; order < row.orders; order += 1) {
          const linked = await callProjects(h, 'POST', `/${made.id}/links`, { payload: { kind: 'order', recordId: (await seedCrmOrder(h.em())).id } });
          expect(linked.statusCode, linked.body).toBe(201);
        }
      }
      await sql(`update "projects" set "created_at" = ? where "id" in (${ids.map(() => '?').join(', ')})`, [new Date(`${DAY}T12:00:00Z`), ...ids]);
      await sweepValues(h);
    });

    it.each([
      { order: 'asc', expected: [0, 1, 2, 3] },
      { order: 'desc', expected: [3, 2, 1, 0] },
    ])('the list sorted by value, $order, over two pages, and each row, hold the value in effect', async ({ order, expected }) => {
      const listed: Array<{ id: string; amount: string | null }> = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const response = await callProjects(
          h,
          'GET',
          `?q=${encodeURIComponent(marker)}&limit=2&sort=value&order=${order}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        expect(response.statusCode, response.body).toBe(200);
        const page = ProjectListResponseSchema.parse(response.json());
        listed.push(...page.items.map((item) => ({ id: item.id, amount: item.value?.amount ?? null })));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor);
      expect(pages).toBe(2);
      expect(listed).toEqual(expected.map((index) => ({ id: ids[index]!, amount: plan[index]!.inEffect })));
    });

    it('projectReadPort gives the value in effect, by id and in a search', async () => {
      const port = () => h.container.resolve<ProjectReadPort>('projectReadPort');
      const read = await withSystemScopeActingFor(TEST_ADMIN_ID, '223: the value in effect through the read port', async () => ({
        one: await Promise.all(ids.map((id) => port().findById(id))),
        found: await port().search({ q: marker, limit: 20 }),
      }));
      expect(read.one.map((record) => [record?.id, record?.valueAmount, record?.valueCurrency])).toEqual(
        ids.map((id) => [id, inEffect(id), 'PLN']),
      );
      expect(read.found.map((record) => [record.id, record.valueAmount]).sort()).toEqual(ids.map((id) => [id, inEffect(id)]).sort());
    });

    it('the analytics figures average the value in effect', async () => {
      const response = await callProjects(h, 'GET', `/analytics/value?from=${DAY}&to=${DAY}`);
      expect(response.statusCode, response.body).toBe(200);
      const answer = ProjectAnalyticsValueResponseSchema.parse(response.json());
      // (10 + 100 + 200 + 1000) / 4; ignoring the override, 250.00 computed or 1015.00 entered by hand.
      expect(answer.data.average).toEqual([{ amount: '327.50', currency: 'PLN', count: 4 }]);
    });
  });

  describe('the setting, revealed (T082)', () => {
    const SETTING = 'projects.automatic_values';
    const write = (cookies: Record<string, string>) =>
      h.app.inject({ method: 'PUT', url: `/api/v1/admin/settings/${SETTING}/value`, cookies, payload: { scope: 'all', value: true } });
    let readerOnly: { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };

    beforeAll(async () => {
      readerOnly = await seedFullReachAdmin(h, 'settings-reader', ['settings:read']);
      undo.push(readerOnly.undo);
    });

    it('is listed, editable, among the module’s settings, and saved by a holder of settings:write', async () => {
      const listed = await h.app.inject({ method: 'GET', url: '/api/v1/admin/settings?groupCode=projects', cookies: PROJECTS_ADMIN });
      expect(listed.statusCode, listed.body).toBe(200);
      const setting = (listed.json() as { groups: Array<{ code: string; settings: Array<{ code: string; editable: boolean }> }> }).groups
        .find((group) => group.code === 'projects')
        ?.settings.find((each) => each.code === SETTING);
      expect(setting).toMatchObject({ code: SETTING, editable: true });
      const saved = await write(PROJECTS_ADMIN);
      expect(saved.statusCode, saved.body).toBe(200);
    });

    it('is refused to an administrator without settings:write (403)', async () => {
      const refused = await write(readerOnly.cookies);
      expect(refused.statusCode, refused.body).toBe(403);
    });

    it('is not editable while Projects is off', async () => {
      const refused = await withModuleOff('projects', 'deactivated', () => write(PROJECTS_ADMIN));
      expect(refused.statusCode, refused.body).toBe(400);
      expect(refused.json()).toMatchObject({ error: { code: 'MODULE_SETTING_READ_ONLY' } });
    });
  });
});
