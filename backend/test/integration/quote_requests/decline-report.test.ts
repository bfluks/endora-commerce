import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminQuoteDeclineReport } from '@endora-commerce/contracts';
import { resolveTenantContext } from '@endora-commerce/platform/composition';
import { withSystemScope } from '@endora-commerce/platform/tenancy';
import { runWithTenantContext, type TenantContext } from '../../../src/tenancy/tenant-context.js';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { withModulesDeactivated } from '../../helpers/modules-deactivated.js';
import { ADMIN_COOKIES, OTHER_TEST_ORGANIZATION_ID, TEST_ADMIN_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { seedOtherTestCustomer } from '../../helpers/seed-organizations.js';
import { AdminRole, AdminUser, OrganizationSalesRepAssignment } from '../../helpers/package-entities.js';
import type { DeclineReportService } from '../../../../packages/modules/quote_requests/src/backend/services/decline-report-service.js';

type Report = AdminQuoteDeclineReport['data'];

/**
 * `specs/225-quote-decline-reasons/` T044 (FR-041 – FR-043, FR-063, SC-003) — the decline report's
 * counts, and their agreement with the list each count's link opens, for three readers.
 *
 * A file of its own: the totals are exact, so no other suite's quotes may be in the period. Every
 * quote here is closed in March 1999, a week that ends on the night Warsaw moves to summer time.
 */
describe('quote_requests — decline report', () => {
  let h: BackendServerHandle;
  const stamp = Date.now();
  const FROM = '1999-03-22';
  const TO = '1999-03-28';
  const ADMIN = { kind: 'admin', adminUserId: TEST_ADMIN_ID } as const;
  const NOWHERE: TenantContext = resolveTenantContext(ADMIN, { allowAll: false, allowedOrganizationIds: [] });
  const EVERYWHERE: TenantContext = resolveTenantContext(ADMIN, { allowAll: true });
  /** Sees every quote. */
  const ALL = { b2b_session: 'stub-admin-session' };
  /** A sales representative of the test Organization: reaches no Organization another one governs. */
  const REP = { b2b_session: `stub-225r-rep-${stamp}` };
  /** A custom role without `rfqs:see_all`: under `own`, sees only the quotes it raised. */
  const SELLER = { b2b_session: `stub-225r-seller-${stamp}` };
  let sellerId = '';
  const reasons = { price: '', delivery: '', onlyHidden: '' };
  const quoteIds: string[] = [];

  const declineReport = () =>
    (h.container.resolve('quoteRequests') as { handle(): { declineReport: DeclineReportService } }).handle().declineReport;
  const sql = <T = unknown>(statement: string, params: unknown[] = []): Promise<T> =>
    h.em().fork().getConnection().execute(statement, params) as Promise<T>;
  const putSetting = async (code: string, value: string) => {
    const res = await h.app.inject({ method: 'PUT', url: `/api/v1/admin/settings/${code}/value`, cookies: ALL, payload: { scope: 'all', value } });
    expect(res.statusCode, res.body).toBeLessThan(300);
  };

  async function reason(code: string, name: string, position: number, archived = false): Promise<string> {
    const id = randomUUID();
    await sql(
      `insert into "quote_decline_reasons" ("id", "code", "default_name", "name", "position", "archived_at", "created_at", "updated_at")
       values (?, ?, ?, ?, ?, ?, now(), now())`,
      [id, code, name, JSON.stringify({ pl: `${name} (pl)` }), position, archived ? new Date() : null],
    );
    return id;
  }

  async function quote(q: {
    status?: string;
    closedAt: string;
    canceledBy?: 'customer' | 'admin' | null;
    reasonId?: string | null;
    shared?: boolean;
    organizationId?: string;
    createdBy?: string;
  }): Promise<string> {
    const id = randomUUID();
    const status = q.status ?? 'Canceled';
    const at = new Date(q.closedAt);
    await sql(
      `insert into "quote_requests"
         ("id", "organization_id", "customer_account_id", "status", "version", "created_at", "updated_at", "business_id", "currency",
          "shared_with_customer", "canceled_at", "expired_at", "superseded_at", "canceled_by", "decline_reason_id", "created_by_admin_user_id")
       values (?, ?, ?, ?, 1, ?, ?, ?, 'PLN', ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        q.organizationId ?? TEST_ORGANIZATION_ID,
        randomUUID(),
        status,
        new Date('1999-01-01T00:00:00Z'),
        at,
        `QR-225R-${stamp}-${quoteIds.length}`,
        q.shared ?? true,
        status === 'Canceled' || status === 'Completed' ? at : null,
        status === 'Expired' ? at : null,
        status === 'Superseded' ? at : null,
        status === 'Canceled' || status === 'Completed' ? (q.canceledBy === undefined ? 'customer' : q.canceledBy) : null,
        q.reasonId ?? null,
        q.createdBy ?? sellerId,
      ],
    );
    quoteIds.push(id);
    return id;
  }

  const get = async <T>(cookies: Record<string, string>, url: string): Promise<T> => {
    const res = await h.app.inject({ method: 'GET', url, cookies });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as T;
  };
  const report = async (cookies: Record<string, string>): Promise<Report> =>
    (await get<{ data: Report }>(cookies, `/api/v1/admin/quote-requests/decline-report?from=${FROM}&to=${TO}`)).data;
  /** How many quotes the list matches for the query of a report link. */
  const listTotal = async (cookies: Record<string, string>, query: URLSearchParams): Promise<number> =>
    (await get<{ pagination: { total: number } }>(cookies, `/api/v1/admin/quote-requests?${query.toString()}&pageSize=1`)).pagination.total;

  /** Every count the report links, with the list query its link carries (admin-api.md §5). */
  function links(body: Report): Array<{ what: string; query: URLSearchParams; count: number }> {
    const base = { scope: 'all', status: 'Canceled', sharing: 'shared', closedFrom: body.range.from, closedTo: body.range.to };
    const out: Array<{ what: string; query: URLSearchParams; count: number }> = [
      { what: 'grand total', query: new URLSearchParams(base), count: body.totals.total },
      { what: 'all / customer', query: new URLSearchParams({ ...base, closedBy: 'customer' }), count: body.totals.customer },
      { what: 'all / admin', query: new URLSearchParams({ ...base, closedBy: 'admin' }), count: body.totals.admin },
    ];
    for (const row of body.rows) {
      const reasonParam: Record<string, string> = row.reason ? { declineReason: row.reason.code } : { withoutDeclineReason: 'true' };
      const name = row.reason?.code ?? 'no reason';
      for (const side of ['customer', 'admin'] as const) {
        out.push({ what: `${name} / ${side}`, query: new URLSearchParams({ ...base, ...reasonParam, closedBy: side }), count: row[side].count });
      }
      if (row.reason !== null || body.totals.closerNotRecorded === 0) {
        out.push({ what: `${name} / total`, query: new URLSearchParams({ ...base, ...reasonParam }), count: row.total.count });
      }
    }
    return out.map(({ what, query, count }) => ({ what, query: new URLSearchParams([...query].map(([k, v]) => [k === 'scope' ? 'assignmentScope' : k, v])), count }));
  }

  async function expectAgreement(cookies: Record<string, string>, body: Report): Promise<void> {
    for (const link of links(body)) {
      expect(await listTotal(cookies, link.query), link.what).toBe(link.count);
    }
  }

  const counts = (body: Report) => ({
    rows: body.rows.map((row) => [row.reason?.code ?? null, row.customer.count, row.admin.count, row.total.count]),
    totals: body.totals,
  });

  beforeAll(async () => {
    h = await setupBackendServer();
    await withSystemScope('specs/225-quote-decline-reasons: seed the report readers', async () => {
      const em = h.orm.em.fork();
      await seedOtherTestCustomer(em);
      const grants = ['rfqs:read', 'customers:read', 'price_lists:read'];
      let rep = await em.findOne(AdminRole, { code: 'sales_representative' });
      if (!rep) rep = em.create(AdminRole, { code: 'sales_representative', name: 'Sales Representative', permissions: grants });
      else rep.permissions = Array.from(new Set([...rep.permissions, ...grants]));
      const custom = em.create(AdminRole, { code: `seller_225r_${stamp}`, name: 'seller (225)', permissions: grants });
      await em.persist([rep, custom]).flush();
      const user = (label: string, adminRoleId: string) =>
        em.create(AdminUser, { email: `225r-${label}-${stamp}@scope.local`, passwordHash: 'x'.repeat(60), adminRoleId, firstName: '225', lastName: label });
      const representative = user('rep', rep.id);
      const colleague = user('colleague', rep.id);
      const seller = user('seller', custom.id);
      await em.persist([representative, colleague, seller]).flush();
      em.create(OrganizationSalesRepAssignment, { organizationId: TEST_ORGANIZATION_ID, adminUserId: representative.id });
      em.create(OrganizationSalesRepAssignment, { organizationId: OTHER_TEST_ORGANIZATION_ID, adminUserId: colleague.id });
      await em.flush();
      sellerId = seller.id;
      ADMIN_COOKIES[REP.b2b_session] = { adminUserId: representative.id };
      ADMIN_COOKIES[SELLER.b2b_session] = { adminUserId: seller.id };
    });
    reasons.price = await reason(`r225_price_${stamp}`, 'Price', 10);
    reasons.delivery = await reason(`r225_delivery_${stamp}`, 'Delivery', 20, true);
    reasons.onlyHidden = await reason(`r225_hidden_${stamp}`, 'Hidden only', 30);
    const { price, delivery, onlyHidden } = reasons;

    await quote({ closedAt: '1999-03-23T10:00:00Z', reasonId: price });
    await quote({ closedAt: '1999-03-24T10:00:00Z', reasonId: price });
    await quote({ closedAt: '1999-03-24T11:00:00Z', reasonId: price, canceledBy: 'admin' });
    await quote({ closedAt: '1999-03-25T10:00:00Z', reasonId: delivery });
    await quote({ closedAt: '1999-03-25T11:00:00Z', canceledBy: 'admin' });
    await quote({ closedAt: '1999-03-26T10:00:00Z' });
    // Closed long ago by somebody nobody recorded (DR-18).
    await quote({ closedAt: '1999-03-26T11:00:00Z', canceledBy: null });
    // Left out: a discarded draft, a quote an order completed since, Expired, Superseded.
    await quote({ closedAt: '1999-03-24T12:00:00Z', reasonId: price, canceledBy: 'admin', shared: false });
    await quote({ closedAt: '1999-03-24T13:00:00Z', reasonId: price, status: 'Completed' });
    await quote({ closedAt: '1999-03-24T14:00:00Z', status: 'Expired' });
    await quote({ closedAt: '1999-03-24T15:00:00Z', status: 'Superseded' });
    // After the period — at noon and at the very midnight that ends it — and the two at its edges: 00:30 on the first day and on the day after the
    // last in Warsaw — winter time at the start, summer time at the end.
    await quote({ closedAt: '1999-03-29T12:00:00Z', reasonId: price });
    await quote({ closedAt: '1999-03-29T00:00:00Z', reasonId: price });
    await quote({ closedAt: '1999-03-21T23:30:00Z', reasonId: price });
    await quote({ closedAt: '1999-03-28T22:30:00Z', reasonId: price, canceledBy: 'admin' });
    // Hidden from the narrowed readers: by reach and by the visibility setting both, with a reason
    // nothing else uses; and by the visibility setting alone.
    await quote({ closedAt: '1999-03-24T16:00:00Z', reasonId: onlyHidden, organizationId: OTHER_TEST_ORGANIZATION_ID, createdBy: randomUUID() });
    await quote({ closedAt: '1999-03-24T17:00:00Z', reasonId: price, canceledBy: 'admin', createdBy: randomUUID() });
  }, 120_000);

  afterAll(async () => {
    if (h) {
      await putSetting('quote_requests.visibility', 'everyone');
      await putSetting('analytics.reporting_time_zone', 'UTC');
      await sql(`delete from "quote_requests" where "business_id" like ?`, [`QR-225R-${stamp}-%`]);
      await sql(`delete from "quote_decline_reasons" where "code" like ?`, [`r225_%_${stamp}`]);
    }
    await teardownBackendServer(h);
  });

  it('counts the shared Canceled quotes of the period by reason and side; a closer not recorded is only in the total', async () => {
    const body = await report(ALL);
    expect(body.range).toEqual({ from: FROM, to: TO, timeZone: 'UTC' });
    expect(counts(body)).toEqual({
      rows: [
        [`r225_price_${stamp}`, 2, 3, 5],
        [`r225_delivery_${stamp}`, 1, 0, 1],
        [`r225_hidden_${stamp}`, 1, 0, 1],
        [null, 1, 1, 2],
      ],
      totals: { customer: 5, admin: 4, closerNotRecorded: 1, total: 10 },
    });
    expect(body.rows[0]).toMatchObject({ customer: { share: 0.4 }, admin: { share: 0.75 }, total: { share: 5 / 9 } });
    expect(body.rows[1]!.reason).toEqual({ code: `r225_delivery_${stamp}`, name: 'Delivery', archived: true });
    const inPolish = await runWithTenantContext(EVERYWHERE, () => declineReport().report({ from: FROM, to: TO }, 'pl'));
    expect(inPolish.rows[0]!.reason!.name).toBe('Price (pl)');
  });

  it('counts days from the reporting time zone\'s midnight, summer time included, and in UTC while analytics is off', async () => {
    await putSetting('analytics.reporting_time_zone', 'Europe/Warsaw');
    try {
      const warsaw = await report(ALL);
      expect(warsaw.range.timeZone).toBe('Europe/Warsaw');
      // The quote of 00:30 on the first day comes in; the one of 00:30 after the last day leaves.
      expect(counts(warsaw).rows[0]).toEqual([`r225_price_${stamp}`, 3, 2, 5]);
      expect(warsaw.totals.total).toBe(10);
      await expectAgreement(ALL, warsaw);

      const off = await withModulesDeactivated(['analytics'], async () => {
        const body = await report(ALL);
        await expectAgreement(ALL, body);
        return body;
      });
      expect(off.range.timeZone).toBe('UTC');
      expect(counts(off).rows[0]).toEqual([`r225_price_${stamp}`, 2, 3, 5]);
    } finally {
      await putSetting('analytics.reporting_time_zone', 'UTC');
    }
  });

  it('agrees with the list each count opens, for a reader who sees all, one narrowed by reach and one by the visibility setting', async () => {
    const all = await report(ALL);
    await expectAgreement(ALL, all);

    const reach = await report(REP);
    expect(counts(reach)).toEqual({
      rows: [
        [`r225_price_${stamp}`, 2, 3, 5],
        [`r225_delivery_${stamp}`, 1, 0, 1],
        [null, 1, 1, 2],
      ],
      totals: { customer: 4, admin: 4, closerNotRecorded: 1, total: 9 },
    });
    await expectAgreement(REP, reach);

    await putSetting('quote_requests.visibility', 'own');
    try {
      const visible = await report(SELLER);
      expect(counts(visible)).toEqual({
        rows: [
          [`r225_price_${stamp}`, 2, 2, 4],
          [`r225_delivery_${stamp}`, 1, 0, 1],
          [null, 1, 1, 2],
        ],
        totals: { customer: 4, admin: 3, closerNotRecorded: 1, total: 8 },
      });
      await expectAgreement(SELLER, visible);
      // The control: under the same setting, the reader who may see all still counts both hidden quotes.
      expect((await report(ALL)).totals.total).toBe(10);
    } finally {
      await putSetting('quote_requests.visibility', 'everyone');
    }
  });

  it('answers zeros to a reader whose reach holds no Organization, while the same data gives numbers', async () => {
    const read = (context: TenantContext) =>
      runWithTenantContext(context, () => declineReport().report({ from: FROM, to: TO }, 'en'));
    expect(await read(NOWHERE)).toEqual({
      range: { from: FROM, to: TO, timeZone: 'UTC' },
      rows: [],
      totals: { customer: 0, admin: 0, closerNotRecorded: 0, total: 0 },
    });
    expect((await read(EVERYWHERE)).totals.total).toBe(10);
  });
});
