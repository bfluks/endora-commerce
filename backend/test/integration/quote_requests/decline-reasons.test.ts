import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES, type QuoteRequestCommandPort, type QuoteRequestReadPort } from '@endora-commerce/contracts';
import { withSystemScope, withSystemScopeActingFor } from '@endora-commerce/platform/tenancy';
import { resolveTenantContext } from '@endora-commerce/platform/composition';
import { runWithTenantContext, type TenantContext } from '../../../src/tenancy/tenant-context.js';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { holdCommand, waitUntilBlocked, type HeldCommand } from '../../helpers/hold-command.js';
import {
  ADMIN_COOKIES,
  OTHER_TEST_CUSTOMER_ID,
  OTHER_TEST_ORGANIZATION_ID,
  TEST_ADMIN_ID,
  TEST_CUSTOMER_ID,
  TEST_ORGANIZATION_ID,
} from '../../helpers/test-actors.js';
import { SEED_PRODUCT_101_ID } from '../../helpers/seed-catalog.js';
import { seedOtherTestCustomer } from '../../helpers/seed-organizations.js';
import { shareQuoteRequestForTest } from '../../helpers/quote-request-share.js';
import { ageQuoteRequest } from '../../helpers/quote-request-age.js';
import { AdminRole, AdminUser, OrganizationSalesRepAssignment } from '../../helpers/package-entities.js';
import type { DeclineReasonService } from '../../../../packages/modules/quote_requests/src/backend/services/decline-reason-service.js';
import type { RfqAdminService } from '../../../../packages/modules/quote_requests/src/backend/services/rfq-admin-service.js';
import type { RfqService } from '../../../../packages/modules/quote_requests/src/backend/services/rfq-service.js';
import type {
  RfqExpiryRule,
  RfqExpiryWorker,
  RfqExpiryWorkerDeps,
} from '../../../../packages/modules/quote_requests/src/backend/services/rfq-expiry-worker.js';

/**
 * `specs/225-quote-decline-reasons/` T006 (FR-001 – FR-005, FR-060; research R-02, R-03) — the
 * platform-wide list of decline reasons and its five Commands.
 *
 * A file of its own: the list is platform-wide, so a filled list here would make every other
 * suite's declines meet it. Each case starts from an empty list and leaves one.
 *
 * PR 1 ships no write route, so the cases drive the module's service under an administrator's
 * tenant context, as a route would.
 */
describe('quote_requests — decline reasons list', () => {
  let h: BackendServerHandle;
  const helds: HeldCommand[] = [];
  const PLATFORM = { b2b_session: 'stub-admin-session' };

  const ADMIN = { kind: 'admin', adminUserId: TEST_ADMIN_ID } as const;
  const ADMIN_EVERYWHERE: TenantContext = resolveTenantContext(ADMIN, { allowAll: true });
  /** An administrator who reaches no Organization. */
  const ADMIN_NOWHERE: TenantContext = resolveTenantContext(ADMIN, { allowAll: false, allowedOrganizationIds: [] });

  const reasons = (): DeclineReasonService =>
    (h.container.resolve('quoteRequests') as { handle(): { declineReasons: DeclineReasonService } }).handle().declineReasons;
  const as = <T>(context: TenantContext, work: () => Promise<T>): Promise<T> => runWithTenantContext(context, work);
  const admin = <T>(work: () => Promise<T>): Promise<T> => as(ADMIN_EVERYWHERE, work);
  const sql = <T = unknown>(statement: string, params: unknown[] = []): Promise<T> =>
    h.em().fork().getConnection().execute(statement, params) as Promise<T>;
  const codeOf = (error: unknown): string | undefined => (error as { code?: string }).code;
  const refusal = async (work: Promise<unknown>): Promise<{ status: number | undefined; code: string | undefined }> => {
    try {
      await work;
    } catch (error) {
      return { status: (error as { statusCode?: number }).statusCode, code: codeOf(error) };
    }
    throw new Error('expected a refusal');
  };
  const auditCount = async (id: string, action: string) =>
    (await sql<Array<{ n: number }>>(`select count(*)::int as "n" from "audit_log_entries" where "object_id" = ? and "action" = ?`, [id, action]))[0]!.n;

  async function insertQuote(options: { organizationId?: string; status?: string; reasonId: string }): Promise<string> {
    const id = randomUUID();
    await sql(
      `insert into "quote_requests"
         ("id", "organization_id", "customer_account_id", "status", "version", "created_at", "updated_at", "business_id",
          "currency", "decline_reason_id", "created_by_admin_user_id")
       values (?, ?, ?, ?, 1, now(), now(), ?, 'PLN', ?, ?)`,
      [id, options.organizationId ?? TEST_ORGANIZATION_ID, randomUUID(), options.status ?? 'Canceled', `QR-225-${id}`, options.reasonId, randomUUID()],
    );
    return id;
  }

  const setVisibility = async (value: 'everyone' | 'own') => {
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/settings/quote_requests.visibility/value',
      cookies: PLATFORM,
      payload: { scope: 'all', value },
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
  };

  async function emptyList(): Promise<void> {
    await sql(`delete from "quote_requests" where "business_id" like 'QR-225-%'`);
    await sql(`delete from "quote_decline_reasons"`);
  }

  beforeAll(async () => {
    h = await setupBackendServer();
    await emptyList();
  }, 120_000);
  afterEach(async () => {
    for (const held of helds.splice(0)) held.restore();
    await emptyList();
  });
  afterAll(async () => {
    if (h) {
      await setVisibility('everyone');
      await emptyList();
    }
    await teardownBackendServer(h);
  });

  it('derives the code from the default name, suffixes a taken one, keeps it through a rename, and lists in the order of adding', async () => {
    const first = await admin(() => reasons().create({ defaultName: 'Price too high', name: { pl: 'Za wysoka cena' } }, 'pl'));
    expect(first).toMatchObject({ code: 'price_too_high', label: 'Za wysoka cena', archivedAt: null });

    const renamed = await admin(() => reasons().update(first.id, { defaultName: 'Too expensive' }, 'en'));
    expect(renamed).toMatchObject({ code: 'price_too_high', defaultName: 'Too expensive', label: 'Too expensive' });

    // Another reason whose name slugs to the code the first one holds.
    const second = await admin(() => reasons().create({ defaultName: 'Price: too high!' }, 'en'));
    const third = await admin(() => reasons().create({ defaultName: 'Delivery time' }, 'en'));
    expect(second.code).toBe('price_too_high_2');

    const listed = await admin(() => reasons().list('en'));
    expect(listed.map((reason) => reason.code)).toEqual(['price_too_high', 'price_too_high_2', 'delivery_time']);
    expect(third.position).toBeGreaterThan(second.position);
    expect(second.position).toBeGreaterThan(first.position);
  });

  it('refuses a default name another reason holds in another case, and one an archived reason holds', async () => {
    const taken = await admin(() => reasons().create({ defaultName: 'Delivery time' }, 'en'));
    await admin(() => reasons().archive(taken.id, 'en'));

    for (const defaultName of ['DELIVERY TIME', 'delivery time']) {
      expect(await refusal(admin(() => reasons().create({ defaultName }, 'en')))).toEqual({
        status: 409,
        code: ERROR_CODES.RFQ_DECLINE_REASON_NAME_TAKEN,
      });
    }
    const other = await admin(() => reasons().create({ defaultName: 'Other supplier' }, 'en'));
    expect(await refusal(admin(() => reasons().update(other.id, { defaultName: 'Delivery Time' }, 'en')))).toEqual({
      status: 409,
      code: ERROR_CODES.RFQ_DECLINE_REASON_NAME_TAKEN,
    });
    expect(await sql(`select "default_name" from "quote_decline_reasons" order by "position"`)).toEqual([
      { default_name: 'Delivery time' },
      { default_name: 'Other supplier' },
    ]);
  });

  it('two adds of one name at once store one row: the second waits for the list and is told the name is taken', async () => {
    const held = holdCommand(h, 'quote_request.decline_reason.create', { after: true });
    helds.push(held);
    const firstAdd = admin(() => reasons().create({ defaultName: 'Lost to competitor' }, 'en'));
    await held.atEnd;
    const secondAdd = refusal(admin(() => reasons().create({ defaultName: 'Lost to competitor' }, 'en')));
    await waitUntilBlocked(h.em(), /pg_advisory_xact_lock/i);
    held.commit();

    expect((await firstAdd).code).toBe('lost_to_competitor');
    expect(await secondAdd).toEqual({ status: 409, code: ERROR_CODES.RFQ_DECLINE_REASON_NAME_TAKEN });
    expect(await sql(`select "code" from "quote_decline_reasons"`)).toEqual([{ code: 'lost_to_competitor' }]);
  });

  it.each([
    ['a Completed quote', { status: 'Completed' }, ADMIN_EVERYWHERE, 'everyone'],
    ['a quote of an Organization the caller may not reach', { organizationId: randomUUID() }, ADMIN_NOWHERE, 'everyone'],
    ['a quote the visibility setting hides from the caller', {}, ADMIN_EVERYWHERE, 'own'],
  ] as const)('refuses to delete a reason %s names, as in use, never a 500', async (_what, quote, caller, visibility) => {
    const used = await admin(() => reasons().create({ defaultName: 'Used reason' }, 'en'));
    const unused = await admin(() => reasons().create({ defaultName: 'Unused reason' }, 'en'));
    await insertQuote({ ...quote, reasonId: used.id });
    await setVisibility(visibility);
    try {
      expect(await refusal(as(caller, () => reasons().delete(used.id)))).toEqual({
        status: 409,
        code: ERROR_CODES.RFQ_DECLINE_REASON_IN_USE,
      });
      // The control: the same caller deletes the reason nothing names.
      await as(caller, () => reasons().delete(unused.id));
    } finally {
      await setVisibility('everyone');
    }
    expect(await sql(`select "code" from "quote_decline_reasons"`)).toEqual([{ code: 'used_reason' }]);
    expect(await auditCount(used.id, 'quote_request.decline_reason.delete')).toBe(0);
    expect(await auditCount(unused.id, 'quote_request.decline_reason.delete')).toBe(1);
  });

  it('archiving twice writes one audit entry, and restoring brings the reason back to the active list', async () => {
    const reason = await admin(() => reasons().create({ defaultName: 'Project cancelled' }, 'en'));
    await admin(() => reasons().archive(reason.id, 'en'));
    await admin(() => reasons().archive(reason.id, 'en'));
    expect(await auditCount(reason.id, 'quote_request.decline_reason.archive')).toBe(1);
    expect(await admin(() => reasons().listForCustomer('en'))).toEqual([]);

    await admin(() => reasons().restore(reason.id, 'en'));
    expect(await auditCount(reason.id, 'quote_request.decline_reason.restore')).toBe(1);
    expect(await admin(() => reasons().listForCustomer('en'))).toEqual([{ code: 'project_cancelled', name: 'Project cancelled' }]);
  });
});

/**
 * `specs/225-quote-decline-reasons/` T008 (FR-010 – FR-016, FR-065; research R-03, R-05) — a decline
 * and a cancel with a reason: the list judged as committed, nothing half written, every path, and the
 * order of refusals over HTTP.
 *
 * The customer's reject route requires a reason (PR 4); the operator's cancel route does not yet,
 * so the cases that need the operator's cancel to **require** one run it through the module's service
 * with the flag on, as the route will once the cancel window offers the reasons.
 */
describe('quote_requests — declining and cancelling with a reason', () => {
  let h: BackendServerHandle;
  const helds: HeldCommand[] = [];
  const clients: Client[] = [];
  const stamp = Date.now();
  const ADMIN = { b2b_session: 'stub-admin-session' };
  const CUSTOMER = { b2b_session: 'stub-customer-session' };
  const REP_SESSION = `stub-225-rep-${stamp}`;
  const HIDDEN_SESSION = `stub-225-own-${stamp}`;
  const QR = '/api/v1/admin/quote-requests';
  const CQ = '/api/v1/quote-requests';
  const UNKNOWN = '00000000-0000-4000-8000-0000002250ff';
  const OPERATOR = { adminUserId: TEST_ADMIN_ID, isPlatformAdmin: true, roleLabel: 'Platform administrator', language: 'en' };

  const sql = <T = unknown>(statement: string, params: unknown[] = []): Promise<T> =>
    h.em().fork().getConnection().execute(statement, params) as Promise<T>;
  const handle = () =>
    (
      h.container.resolve('quoteRequests') as {
        handle(): {
          declineReasons: DeclineReasonService;
          adminService: RfqAdminService;
          rfqService: RfqService;
          expiryWorker: RfqExpiryWorker;
        };
      }
    ).handle();
  const asPlatform = <T>(work: () => Promise<T>) => withSystemScopeActingFor(TEST_ADMIN_ID, 'specs/225-quote-decline-reasons: an operator', work);
  const inject = (method: 'GET' | 'POST' | 'PUT', url: string, cookies: Record<string, string>, payload?: unknown) =>
    h.app.inject({ method, url, cookies, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
  const codeOf = (res: { body: string }) => (JSON.parse(res.body) as { error?: { code: string } }).error?.code;
  const normalised = (body: string, id: string) => body.replace(/"(requestId|traceId)":"[^"]*"/g, '"$1":"-"').split(id).join('<id>');
  const reasons = () => handle().declineReasons;
  const addReason = (defaultName: string) => asPlatform(() => reasons().create({ defaultName }, 'en'));
  const cancelRequired = (id: string, reasonCode?: string) =>
    asPlatform(() =>
      handle().adminService.cancel(OPERATOR, id, null, undefined, { ...(reasonCode ? { reasonCode } : {}), requireDeclineReason: true }),
    );
  const refusalOf = async (work: Promise<unknown>) => {
    try {
      await work;
    } catch (error) {
      return { status: (error as { statusCode?: number }).statusCode, code: (error as { code?: string }).code };
    }
    throw new Error('expected a refusal');
  };
  const footprint = async (id: string) => ({
    quote: (await sql<Array<Record<string, unknown>>>(`select "status", "version", "decline_reason_id", "canceled_by", "cancellation_reason" from "quote_requests" where "id" = ?`, [id]))[0],
    events: (await sql<Array<{ n: number }>>(`select count(*)::int as "n" from "quote_request_events" where "quote_request_id" = ?`, [id]))[0]!.n,
    notifications: (await sql<Array<{ n: number }>>(`select count(*)::int as "n" from "quote_request_notifications" where "quote_request_id" = ?`, [id]))[0]!.n,
  });
  const closure = async (id: string) =>
    (await sql<Array<{ status: string; code: string | null; canceled_by: string | null }>>(
      `select q."status", r."code", q."canceled_by" from "quote_requests" q left join "quote_decline_reasons" r on r."id" = q."decline_reason_id" where q."id" = ?`,
      [id],
    ))[0]!;

  /** An operator's quote for `organizationId`; shared unless asked otherwise. */
  async function operatorQuote(options: { organizationId?: string; customerAccountId?: string; shared?: boolean } = {}) {
    const created = await inject('POST', QR, ADMIN, {
      organizationId: options.organizationId ?? TEST_ORGANIZATION_ID,
      customerAccountId: options.customerAccountId ?? TEST_CUSTOMER_ID,
      items: [{ productId: SEED_PRODUCT_101_ID, quantity: 2, agreedUnitPrice: 10 }],
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = (created.json() as { data: { id: string } }).data;
    if (options.shared !== false) await shareQuoteRequestForTest(h.app, id);
    const [row] = await sql<Array<{ current_revision_number: number }>>(`select "current_revision_number" from "quote_requests" where "id" = ?`, [id]);
    return { id, revision: row!.current_revision_number };
  }

  /** A customer's own request nobody has answered yet. */
  async function customerRequest() {
    const created = await inject('POST', CQ, CUSTOMER, { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1 }] });
    expect(created.statusCode, created.body).toBe(201);
    const data = (created.json() as { data: { id: string; currentRevisionNumber: number } }).data;
    return { id: data.id, revision: data.currentRevisionNumber };
  }

  const reject = (id: string, revision: number, body: Record<string, unknown> = {}, cookies = CUSTOMER) =>
    inject('POST', `${CQ}/${id}/reject-revision`, cookies, { expectedRevisionNumber: revision, ...body });
  const cancel = (id: string, body: Record<string, unknown> = {}, cookies: Record<string, string> = ADMIN) =>
    inject('POST', `${QR}/${id}/cancel`, cookies, body);

  /** Another connection holding the list's lock exclusively, as a list write does, until released. */
  async function holdList(): Promise<() => Promise<void>> {
    const client = new Client({ connectionString: String(h.orm.config.get('clientUrl')) });
    await client.connect();
    clients.push(client);
    await client.query('begin');
    await client.query(`select pg_advisory_xact_lock(hashtextextended('quote_requests.decline_reasons', 0))`);
    return async () => {
      await client.query('rollback');
    };
  }

  beforeAll(async () => {
    h = await setupBackendServer();
    await sql(`delete from "quote_decline_reasons"`);
    await seedOtherTestCustomer(h.em().fork());
    // A representative who reaches the other Organization only (the test Organization is a
    // colleague's), and a custom-role operator whom `own` visibility hides the quotes from.
    await withSystemScope('specs/225-quote-decline-reasons: seed the operators', async () => {
      const em = h.orm.em.fork();
      let rep = await em.findOne(AdminRole, { code: 'sales_representative' });
      const grants = ['rfqs:handle', 'customers:read'];
      if (!rep) rep = em.create(AdminRole, { code: 'sales_representative', name: 'Sales Representative', permissions: grants });
      else rep.permissions = Array.from(new Set([...rep.permissions, ...grants]));
      const seller = em.create(AdminRole, { code: `seller_225_${stamp}`, name: 'Seller (225)', permissions: ['rfqs:handle', 'customers:read'] });
      await em.persist([rep, seller]).flush();
      const user = (label: string, adminRoleId: string) =>
        em.create(AdminUser, { email: `225-${label}-${stamp}@scope.local`, passwordHash: 'x'.repeat(60), adminRoleId, firstName: '225', lastName: label });
      const outOfReach = user('out', rep.id);
      const colleague = user('colleague', rep.id);
      const hidden = user('own', seller.id);
      await em.persist([outOfReach, colleague, hidden]).flush();
      await em
        .persist([
          em.create(OrganizationSalesRepAssignment, { organizationId: OTHER_TEST_ORGANIZATION_ID, adminUserId: outOfReach.id }),
          em.create(OrganizationSalesRepAssignment, { organizationId: TEST_ORGANIZATION_ID, adminUserId: colleague.id }),
        ])
        .flush();
      ADMIN_COOKIES[REP_SESSION] = { adminUserId: outOfReach.id };
      ADMIN_COOKIES[HIDDEN_SESSION] = { adminUserId: hidden.id };
    });
  }, 120_000);
  afterEach(async () => {
    for (const held of helds.splice(0)) held.restore();
    for (const client of clients.splice(0)) await client.end().catch(() => undefined);
    await sql(`update "quote_requests" set "decline_reason_id" = null where "decline_reason_id" is not null`);
    await sql(`delete from "quote_decline_reasons"`);
  });
  afterAll(async () => {
    delete ADMIN_COOKIES[REP_SESSION];
    delete ADMIN_COOKIES[HIDDEN_SESSION];
    await teardownBackendServer(h);
  });

  it('a required cancel waits for an add held open and is judged by the list it commits: the reason is then required', async () => {
    const quote = await operatorQuote();
    const held = holdCommand(h, 'quote_request.decline_reason.create', { after: true });
    helds.push(held);
    const adding = addReason('Lost to competitor');
    await held.atEnd;
    const cancelling = refusalOf(cancelRequired(quote.id));
    await waitUntilBlocked(h.em(), /pg_advisory_xact_lock_shared/i);
    held.commit();
    await adding;
    expect(await cancelling).toEqual({ status: 422, code: ERROR_CODES.RFQ_DECLINE_REASON_REQUIRED });
    expect((await closure(quote.id)).status).toBe('Created from admin');
  });

  it('a cancel naming a reason waits for its archive held open and is refused once it commits', async () => {
    const quote = await operatorQuote();
    const reason = await addReason('Delivery time');
    const held = holdCommand(h, 'quote_request.decline_reason.archive', { after: true });
    helds.push(held);
    const archiving = asPlatform(() => reasons().archive(reason.id, 'en'));
    await held.atEnd;
    const cancelling = refusalOf(cancelRequired(quote.id, 'delivery_time'));
    await waitUntilBlocked(h.em(), /pg_advisory_xact_lock_shared/i);
    held.commit();
    await archiving;
    expect(await cancelling).toEqual({ status: 422, code: ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE });
  });

  it('a refused cancel leaves status, history and notifications as they were; the same cancel with a reason writes them', async () => {
    const quote = await operatorQuote();
    await addReason('Price too high');
    const before = await footprint(quote.id);
    expect(await refusalOf(cancelRequired(quote.id))).toEqual({ status: 422, code: ERROR_CODES.RFQ_DECLINE_REASON_REQUIRED });
    expect(await footprint(quote.id)).toEqual(before);

    await cancelRequired(quote.id, 'price_too_high');
    const after = await footprint(quote.id);
    expect(after.quote).toMatchObject({ status: 'Canceled', canceled_by: 'admin' });
    expect(after.events).toBeGreaterThan(before.events);
    expect(after.notifications).toBeGreaterThan(before.notifications);
  });

  it('discarding an unshared draft and the command port succeed without a reason while one is active', async () => {
    await addReason('Price too high');
    const draft = await operatorQuote({ shared: false });
    await cancelRequired(draft.id);
    expect(await closure(draft.id)).toEqual({ status: 'Canceled', code: null, canceled_by: 'admin' });

    const viaPort = await operatorQuote();
    const port = h.container.resolve<QuoteRequestCommandPort>('quoteRequestCommandPort');
    const record = await asPlatform(() => port.cancel(viaPort.id, { reason: null }));
    expect(record).toMatchObject({ status: 'Canceled', canceledBy: 'admin' });
  });

  it("the customer's HTTP decline without a reason is refused while a reason is active, writing nothing; the operator's HTTP cancel still succeeds and stores none", async () => {
    await addReason('Price too high');
    const offered = await operatorQuote();
    const before = await footprint(offered.id);
    const declined = await reject(offered.id, offered.revision);
    expect(declined.statusCode, declined.body).toBe(422);
    expect(codeOf(declined)).toBe(ERROR_CODES.RFQ_DECLINE_REASON_REQUIRED);
    expect(await footprint(offered.id)).toEqual(before);

    const open = await operatorQuote();
    const cancelled = await cancel(open.id);
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(await closure(open.id)).toEqual({ status: 'Canceled', code: null, canceled_by: 'admin' });
  });

  it("the buyer's Command with the requirement on refuses a decline without a reason, writing nothing; with one it closes", async () => {
    await addReason('Price too high');
    const quote = await operatorQuote();
    const buyer = resolveTenantContext({ kind: 'customer', customerAccountId: TEST_CUSTOMER_ID, organizationId: TEST_ORGANIZATION_ID });
    const ctx = { customerAccountId: TEST_CUSTOMER_ID, organizationId: TEST_ORGANIZATION_ID };
    const decline = (reasonCode?: string) =>
      runWithTenantContext(buyer, () =>
        handle().rfqService.rejectRevision(quote.id, ctx, quote.revision, 'Too dear', {
          ...(reasonCode ? { reasonCode } : {}),
          requireDeclineReason: true,
        }),
      );
    const before = await footprint(quote.id);

    expect(await refusalOf(decline())).toEqual({ status: 422, code: ERROR_CODES.RFQ_DECLINE_REASON_REQUIRED });
    expect(await footprint(quote.id)).toEqual(before);

    await decline('price_too_high');
    expect(await closure(quote.id)).toEqual({ status: 'Canceled', code: 'price_too_high', canceled_by: 'customer' });
  });

  it("the command port's cancel answers the reason it stored, every name of it", async () => {
    await asPlatform(() => reasons().create({ defaultName: 'Price too high', name: { pl: 'Za wysoka cena' } }, 'en'));
    const quote = await operatorQuote();
    const port = h.container.resolve<QuoteRequestCommandPort>('quoteRequestCommandPort');
    const record = await asPlatform(() => port.cancel(quote.id, { reason: 'Volume too small', reasonCode: 'price_too_high' }));
    expect(record).toMatchObject({
      status: 'Canceled',
      canceledBy: 'admin',
      cancellationReason: 'Volume too small',
      declineReason: { code: 'price_too_high', defaultName: 'Price too high', name: { pl: 'Za wysoka cena' } },
    });
  });

  /**
   * PR 1's wiring of `closerFromHistory` (the module's `index.ts`), through the real command port: a
   * *Canceled* quote whose `canceled_by` a release before `specs/225-quote-decline-reasons/` left empty answers its closer from its
   * `canceled` history entry. The empty column is the fixture; the closing went through the routes.
   */
  it.each(['customer', 'admin'] as const)("the command port's record of a quote closed by the %s, its canceled_by empty, reads the closer from history", async (closer) => {
    const quote = await operatorQuote();
    const closed = closer === 'customer' ? await reject(quote.id, quote.revision) : await cancel(quote.id);
    expect(closed.statusCode, closed.body).toBe(200);
    expect((await closure(quote.id)).canceled_by).toBe(closer);
    await sql(`update "quote_requests" set "canceled_by" = null where "id" = ?`, [quote.id]);
    expect((await closure(quote.id)).canceled_by).toBeNull();

    const port = h.container.resolve<QuoteRequestCommandPort>('quoteRequestCommandPort');
    const record = await asPlatform(() => port.assign(quote.id, { adminUserId: TEST_ADMIN_ID }));
    expect(record).toMatchObject({ status: 'Canceled', canceledBy: closer });
    expect((await closure(quote.id)).canceled_by).toBeNull();
  });

  it("a reason archived after a cancel is still named by the quote's detail, its history and the read port (FR-025)", async () => {
    const reason = await addReason('Price too high');
    const quote = await operatorQuote();
    const res = await cancel(quote.id, { reasonCode: 'price_too_high' });
    expect(res.statusCode, res.body).toBe(200);
    await asPlatform(() => reasons().archive(reason.id, 'en'));
    expect((await reasons().list('en', { activeOnly: true })).map((row) => row.code)).toEqual([]);

    const named = { code: 'price_too_high', name: 'Price too high' };
    const detail = await inject('GET', `${QR}/${quote.id}`, ADMIN);
    expect((detail.json() as { data: unknown }).data).toMatchObject({ declineReason: named });
    const history = await inject('GET', `${QR}/${quote.id}/history`, ADMIN);
    const entries = (history.json() as { data: { entries: Array<{ kind: string; declineReason?: unknown }> } }).data.entries;
    expect(entries.find((entry) => entry.kind === 'canceled')).toMatchObject({ declineReason: named });
    const record = await asPlatform(() => h.container.resolve<QuoteRequestReadPort>('quoteRequestReadPort').findById(quote.id));
    expect(record).toMatchObject({ declineReason: { code: 'price_too_high', defaultName: 'Price too high' } });
  });

  it('expiry and superseding close a quote without a reason while one is active (FR-016)', async () => {
    await addReason('Price too high');
    // Expiry: a pass whose rule reaches only a quote nobody touched for ten years.
    const lapsed = await operatorQuote();
    await ageQuoteRequest(h.em(), lapsed.id, new Date(Date.now() - 3650 * 24 * 60 * 60 * 1000));
    const [{ sales_channel_id: channel } = { sales_channel_id: null }] = await sql<Array<{ sales_channel_id: string | null }>>(
      `select "sales_channel_id" from "quote_requests" where "id" = ?`,
      [lapsed.id],
    );
    const rule: RfqExpiryRule = { byChannel: new Map(channel ? [[channel, 3000]] : []), withoutChannel: 3000 };
    // The module's own worker class and dependencies, with this rule: a type-only import keeps the
    // module's entities loaded once.
    const worker = handle().expiryWorker;
    const Worker = worker.constructor as new (deps: RfqExpiryWorkerDeps) => RfqExpiryWorker;
    const deps = (worker as unknown as { deps: RfqExpiryWorkerDeps }).deps;
    const sweep = await new Worker({ ...deps, resolveExpiryRule: async () => rule }).sweep();
    expect(sweep.failedCount).toBe(0);
    expect(await closure(lapsed.id)).toEqual({ status: 'Expired', code: null, canceled_by: null });

    // Superseding: sharing a derived quote whose choice is *close* closes its base.
    const base = await operatorQuote();
    const derived = await inject('POST', QR, ADMIN, {
      organizationId: TEST_ORGANIZATION_ID,
      customerAccountId: TEST_CUSTOMER_ID,
      baseQuoteRequestId: base.id,
      baseQuoteOnShare: 'close',
      items: [{ productId: SEED_PRODUCT_101_ID, quantity: 3, agreedUnitPrice: 11 }],
    });
    expect(derived.statusCode, derived.body).toBe(201);
    const shared = await inject('POST', `${QR}/${(derived.json() as { data: { id: string } }).data.id}/share`, ADMIN, {});
    expect(shared.statusCode, shared.body).toBe(200);
    expect(await closure(base.id)).toEqual({ status: 'Superseded', code: null, canceled_by: null });
  });

  it('a named archived reason is refused on the customer\'s decline, the operator\'s cancel and the command port alike', async () => {
    const archived = await addReason('Out of budget');
    await asPlatform(() => reasons().archive(archived.id, 'en'));
    const quote = await operatorQuote();
    const port = h.container.resolve<QuoteRequestCommandPort>('quoteRequestCommandPort');

    const declined = await reject(quote.id, quote.revision, { reasonCode: 'out_of_budget' });
    expect([declined.statusCode, codeOf(declined)]).toEqual([422, ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE]);
    const cancelled = await cancel(quote.id, { reasonCode: 'out_of_budget' });
    expect([cancelled.statusCode, codeOf(cancelled)]).toEqual([422, ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE]);
    expect(await refusalOf(asPlatform(() => port.cancel(quote.id, { reason: null, reasonCode: 'out_of_budget' })))).toEqual({
      status: 422,
      code: ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE,
    });
    expect((await closure(quote.id)).status).toBe('Created from admin');
  });

  it.each([
    ['withdrawing a request nobody answered', 'unanswered'],
    ['declining an offer past its validity date', 'lapsed'],
  ] as const)('%s still succeeds, and stores the reason and the customer as closer', async (_what, kind) => {
    await addReason('Found it elsewhere');
    const quote = kind === 'unanswered' ? await customerRequest() : await operatorQuote();
    if (kind === 'lapsed') await sql(`update "quote_requests" set "expires_at" = now() - interval '2 days' where "id" = ?`, [quote.id]);
    const res = await reject(quote.id, quote.revision, { reasonCode: 'found_it_elsewhere', reason: 'Bought locally' });
    expect(res.statusCode, res.body).toBe(200);
    expect(await closure(quote.id)).toEqual({ status: 'Canceled', code: 'found_it_elsewhere', canceled_by: 'customer' });
  });

  describe('the order of refusals, with a reason the list does not hold (FR-065)', () => {
    it("the customer's decline: one 404 for an unknown, a malformed, an unshared and a foreign id, while the list is locked; then the quote's own codes; the open quote's 422 last", async () => {
      const open = await operatorQuote();
      const unshared = await operatorQuote({ shared: false });
      const foreign = await operatorQuote({ organizationId: OTHER_TEST_ORGANIZATION_ID, customerAccountId: OTHER_TEST_CUSTOMER_ID });
      const superseded = await operatorQuote();
      await sql(`update "quote_requests" set "status" = 'Superseded', "superseded_at" = now(), "version" = "version" + 1 where "id" = ?`, [superseded.id]);
      const closed = await operatorQuote();
      await sql(`update "quote_requests" set "status" = 'Canceled', "canceled_at" = now(), "version" = "version" + 1 where "id" = ?`, [closed.id]);
      const body = { reasonCode: 'no_such_reason' };

      const release = await holdList();
      const notFound = [];
      for (const id of [UNKNOWN, 'not-a-uuid', unshared.id, foreign.id]) {
        const res = await reject(id, 1, body);
        expect(res.statusCode, id).toBe(404);
        notFound.push(normalised(res.body, id));
      }
      expect(new Set(notFound).size).toBe(1);
      // The control: the open quote's decline does wait for the list.
      const waiting = reject(open.id, open.revision, body);
      await waitUntilBlocked(h.em(), /pg_advisory_xact_lock_shared/i);
      await release();
      expect(codeOf(await waiting)).toBe(ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE);

      expect(codeOf(await reject(superseded.id, superseded.revision, body))).toBe(ERROR_CODES.RFQ_SUPERSEDED);
      expect(codeOf(await reject(closed.id, closed.revision, body))).toBe(ERROR_CODES.RFQ_NOT_QUOTED);
    });

    it("the operator's cancel: one 404 for an unknown, a malformed, a foreign and a hidden id, while the list is locked; then the quote's own codes; the open quote's 422 last", async () => {
      const open = await operatorQuote();
      const superseded = await operatorQuote();
      await sql(`update "quote_requests" set "status" = 'Superseded', "superseded_at" = now(), "version" = "version" + 1 where "id" = ?`, [superseded.id]);
      const closed = await operatorQuote();
      await sql(`update "quote_requests" set "status" = 'Canceled', "canceled_at" = now(), "version" = "version" + 1 where "id" = ?`, [closed.id]);
      const body = { reasonCode: 'no_such_reason' };
      const setVisibility = async (value: 'everyone' | 'own') => {
        const res = await inject('PUT', '/api/v1/admin/settings/quote_requests.visibility/value', ADMIN, { scope: 'all', value });
        expect(res.statusCode, res.body).toBeLessThan(300);
      };

      await setVisibility('own');
      const release = await holdList();
      try {
        const notFound = [];
        for (const [id, cookies] of [
          [UNKNOWN, ADMIN],
          ['not-a-uuid', ADMIN],
          [open.id, { b2b_session: REP_SESSION }],
          [open.id, { b2b_session: HIDDEN_SESSION }],
        ] as const) {
          const res = await cancel(id, body, cookies);
          expect(res.statusCode, `${id} ${cookies.b2b_session}`).toBe(404);
          notFound.push(normalised(res.body, id));
        }
        expect(new Set(notFound).size).toBe(1);
        const waiting = cancel(open.id, body);
        await waitUntilBlocked(h.em(), /pg_advisory_xact_lock_shared/i);
        await release();
        expect(codeOf(await waiting)).toBe(ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE);
      } finally {
        await release().catch(() => undefined);
        await setVisibility('everyone');
      }
      expect(codeOf(await cancel(superseded.id, body))).toBe(ERROR_CODES.RFQ_SUPERSEDED);
      expect(codeOf(await cancel(closed.id, body))).toBe(ERROR_CODES.RFQ_NOT_QUOTED);
    });

    it('with the requirement on, the visible open quote is refused for lacking a reason', async () => {
      await addReason('Price too high');
      const quote = await operatorQuote();
      expect(await refusalOf(cancelRequired(quote.id))).toEqual({ status: 422, code: ERROR_CODES.RFQ_DECLINE_REASON_REQUIRED });
    });
  });
});
