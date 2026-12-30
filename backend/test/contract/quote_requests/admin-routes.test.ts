import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  setupBackendServer,
  teardownBackendServer,
  type BackendServerHandle,
} from '../../helpers/test-server.js';
import { SEED_PRODUCT_101_ID } from '../../helpers/seed-catalog.js';
import { TEST_ADMIN_ID, TEST_CUSTOMER_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import {
  adminCreateQuoteRequestSchema,
  quoteRequestSchema,
  RFQ_CREATED_BY_ADMIN_EVENT,
  type RfqCreatedByAdminEventPayload,
} from '@endora-commerce/contracts';

/**
 * T037 — Admin-facing Quote Requests routes for US2 (approve, cancel,
 * list, get, assign).
 */
describe('Admin Quote Requests routes (US2)', () => {
  let h: BackendServerHandle;

  beforeAll(async () => {
    h = await setupBackendServer();
  });

  afterAll(async () => {
    await teardownBackendServer(h);
  });

  async function createPendingRfq(): Promise<{ id: string; version: number }> {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v1/quote-requests',
      cookies: { b2b_session: 'stub-customer-session' },
      payload: {
        items: [{ productId: SEED_PRODUCT_101_ID, quantity: 5 }],
      },
    });
    const body = res.json() as { data: { id: string; version: number } };
    return body.data;
  }

  /**
   * The optional, opaque `origin` of the admin create request and the event
   * that hands it on (feature 143, US10).
   */
  it('accepts an optional origin on the admin create request and answers without it', async () => {
    const payload = {
      organizationId: TEST_ORGANIZATION_ID,
      customerAccountId: TEST_CUSTOMER_ID,
      items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1, agreedUnitPrice: 5 }],
    };
    const origin = { type: 'crm_opportunity', id: '00000000-0000-4000-8000-00000000c0de' };
    expect(adminCreateQuoteRequestSchema.safeParse(payload).success).toBe(true);
    expect(adminCreateQuoteRequestSchema.safeParse({ ...payload, origin }).success).toBe(true);
    expect(adminCreateQuoteRequestSchema.safeParse({ ...payload, origin: { type: 'x' } }).success).toBe(false);
    expect(RFQ_CREATED_BY_ADMIN_EVENT).toBe('rfq.created_by_admin.v1');

    const events: unknown[] = [];
    const off = h.eventBus.on(RFQ_CREATED_BY_ADMIN_EVENT as never, (event: unknown) => {
      events.push(event);
    });
    try {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/admin/quote-requests',
        cookies: { b2b_session: 'stub-admin-session' },
        payload: { ...payload, origin },
      });
      expect(res.statusCode, res.body).toBe(201);
      const data = (res.json() as { data: Record<string, unknown> & { id: string } }).data;
      expect(data).not.toHaveProperty('origin');
      // The emitter does not wait for the bus: this listener hears the event
      // once every composed subscriber has had it.
      await vi.waitFor(() => expect(events).toHaveLength(1), { timeout: 10_000, interval: 20 });
      // The published payload shape, held as a type.
      const expected: RfqCreatedByAdminEventPayload = {
        rfqId: data.id,
        organizationId: TEST_ORGANIZATION_ID,
        adminUserId: TEST_ADMIN_ID,
        origin,
      };
      expect(events).toEqual([expect.objectContaining(expected)]);
    } finally {
      off();
    }

    const refused = await h.app.inject({
      method: 'POST',
      url: '/api/v1/admin/quote-requests',
      cookies: { b2b_session: 'stub-admin-session' },
      payload: { ...payload, origin: { type: 'crm_opportunity', id: 'not-a-uuid' } },
    });
    expect(refused.statusCode, refused.body).toBe(400);
    expect((refused.json() as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
  });

  /**
   * A Pending request the operator has priced — the only kind `approve`
   * accepts. Approving needs an agreed unit price on every line, and a request
   * as the customer raises it has none.
   */
  async function createPricedPendingRfq(): Promise<{ id: string; version: number }> {
    const created = await createPendingRfq();
    const res = await h.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/quote-requests/${created.id}`,
      cookies: { b2b_session: 'stub-admin-session' },
      headers: { 'if-match': `"${created.version}"` },
      payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 5, agreedUnitPrice: 9.0 }] },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { data: { id: string; version: number } }).data;
  }

  it('lists Pending Quote Requests visible to the admin', async () => {
    const created = await createPendingRfq();
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/v1/admin/quote-requests',
      cookies: { b2b_session: 'stub-admin-session' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: Array<{ id: string; status: string }> };
    expect(body.data.find((r) => r.id === created.id)?.status).toBe('Pending');
  });

  it('names each listed status in the response language, beside its code (issue #455)', async () => {
    const created = await createPendingRfq();
    // An administrator's language is the stored preference, not a header.
    const setLanguage = async (preferredLanguage: 'en' | 'pl' | null) => {
      const res = await h.app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/me/preferred-language',
        cookies: { b2b_session: 'stub-admin-session' },
        payload: { preferredLanguage },
      });
      expect(res.statusCode, res.body).toBe(200);
    };
    const named = async (language: 'en' | 'pl') => {
      await setLanguage(language);
      const res = await h.app.inject({
        method: 'GET',
        url: '/api/v1/admin/quote-requests',
        cookies: { b2b_session: 'stub-admin-session' },
      });
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json() as { data: Array<{ id: string; status: string; statusName?: string }> };
      const row = body.data.find((r) => r.id === created.id);
      return [row?.status, row?.statusName];
    };
    try {
      expect(await named('pl')).toEqual(['Pending', 'Oczekujące']);
      expect(await named('en')).toEqual(['Pending', 'Pending']);
    } finally {
      await setLanguage(null);
    }
  });

  it('approves a priced Pending Quote Request', async () => {
    const created = await createPricedPendingRfq();
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/admin/quote-requests/${created.id}/approve`,
      cookies: { b2b_session: 'stub-admin-session' },
      headers: { 'if-match': `"${created.version}"` },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      data: { status: string; approvedAt: string | null; events: Array<{ eventType: string }> };
    };
    expect(body.data.status).toBe('Approved');
    expect(body.data.approvedAt).not.toBeNull();
    expect(body.data.events.map((e) => e.eventType)).toContain('approved');
  });

  it('cancels a Pending Quote Request and persists the reason', async () => {
    const created = await createPendingRfq();
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/admin/quote-requests/${created.id}/cancel`,
      cookies: { b2b_session: 'stub-admin-session' },
      headers: { 'if-match': `"${created.version}"` },
      payload: { reason: 'Out of stock for the requested volume' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      data: { status: string; cancellationReason: string | null };
    };
    expect(body.data.status).toBe('Canceled');
    expect(body.data.cancellationReason).toBe('Out of stock for the requested volume');
  });

  it('rejects approval on a stale If-Match header (409)', async () => {
    const created = await createPendingRfq();
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/admin/quote-requests/${created.id}/approve`,
      cookies: { b2b_session: 'stub-admin-session' },
      headers: { 'if-match': '"999"' },
      payload: {},
    });
    expect(res.statusCode).toBe(409);
  });

  it('refuses approval of a request with an unpriced line (409 QUOTE_INCOMPLETE)', async () => {
    const created = await createPendingRfq();
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/admin/quote-requests/${created.id}/approve`,
      cookies: { b2b_session: 'stub-admin-session' },
      headers: { 'if-match': `"${created.version}"` },
      payload: {},
    });
    expect(res.statusCode).toBe(409);
    expect((res.json() as { error: { code: string } }).error.code).toBe('QUOTE_INCOMPLETE');
  });

  it('rejects approval on a terminal status (409)', async () => {
    const created = await createPricedPendingRfq();
    // First approve succeeds.
    const first = await h.app.inject({
      method: 'POST',
      url: `/api/v1/admin/quote-requests/${created.id}/approve`,
      cookies: { b2b_session: 'stub-admin-session' },
      headers: { 'if-match': `"${created.version}"` },
      payload: {},
    });
    expect(first.statusCode).toBe(200);
    // Second approve on the now-Approved row should be refused.
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/admin/quote-requests/${created.id}/approve`,
      cookies: { b2b_session: 'stub-admin-session' },
      payload: {},
    });
    expect(res.statusCode).toBe(409);
    expect((res.json() as { error: { code: string } }).error.code).toBe('RFQ_NOT_QUOTED');
  });
  /**
   * Feature 146, T042 — the admin detail carries what the rep's screen needs:
   * the stored at-request reference, the customer's proposal (with the
   * submission-record fallback of research R4 for a row a pre-146 revision
   * stripped), the packaging snapshot, and the request's sales channel.
   */
  describe('146 — reference price, proposal, packaging and channel on the admin detail', () => {
    const admin = { b2b_session: 'stub-admin-session' };

    async function createProposed(desiredUnitPrice: number): Promise<{ id: string; version: number }> {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/quote-requests',
        cookies: { b2b_session: 'stub-customer-session' },
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 5, desiredUnitPrice }] },
      });
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { data: { id: string; version: number } }).data;
    }

    async function adminDetail(id: string): Promise<{
      salesChannelId?: unknown;
      items: Array<Record<string, unknown>>;
    }> {
      const res = await h.app.inject({
        method: 'GET',
        url: `/api/v1/admin/quote-requests/${id}`,
        cookies: admin,
      });
      expect(res.statusCode, res.body).toBe(200);
      return (res.json() as { data: { items: Array<Record<string, unknown>> } }).data;
    }

    it('answers the stored reference, the proposal, the packaging keys and salesChannelId', async () => {
      const created = await createProposed(8);
      const capturedAt = '2026-10-01T10:00:00.000Z';
      await h
        .em()
        .getConnection()
        .execute(
          `update "quote_request_items" set reference_unit_price = ?, reference_currency = ?, ` +
            `reference_captured_at = ?, packaging_unit_name = ?, packaging_unit_base_quantity = ? ` +
            `where quote_request_id = ?`,
          ['10.00', 'PLN', capturedAt, 'Box of 10', 10, created.id],
        );

      const detail = await adminDetail(created.id);
      expect(detail).toHaveProperty('salesChannelId');
      expect(detail.salesChannelId === null || typeof detail.salesChannelId === 'string').toBe(true);
      expect(detail.items[0]).toMatchObject({
        referencePrice: { amount: 10, currency: 'PLN', capturedAt },
        customerProposedUnitPrice: 8,
        desiredUnitPrice: 8,
        packagingUnitName: 'Box of 10',
        packagingUnitBaseQuantity: 10,
      });
    });

    it('answers referencePrice null and customerProposedUnitPrice null when neither is stored', async () => {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/quote-requests',
        cookies: { b2b_session: 'stub-customer-session' },
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1 }] },
      });
      expect(res.statusCode, res.body).toBe(201);
      const id = (res.json() as { data: { id: string } }).data.id;
      await h
        .em()
        .getConnection()
        .execute(
          `update "quote_request_items" set reference_unit_price = null, reference_currency = null, ` +
            `reference_captured_at = null where quote_request_id = ?`,
          [id],
        );
      const [item] = (await adminDetail(id)).items;
      expect(item).toHaveProperty('referencePrice', null);
      expect(item).toHaveProperty('customerProposedUnitPrice', null);
      expect(item).toHaveProperty('packagingUnitName', null);
      expect(item).toHaveProperty('packagingUnitBaseQuantity', null);
    });

    it('falls back to the submission record for a revised line whose row lost the proposal (R4, US1 #4)', async () => {
      const created = await createProposed(8);
      const modified = await h.app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/quote-requests/${created.id}`,
        cookies: admin,
        headers: { 'if-match': `"${created.version}"` },
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 5, agreedUnitPrice: 9 }] },
      });
      expect(modified.statusCode, modified.body).toBe(200);
      // A revision written before feature 146 rewrote the row without the proposal.
      await h
        .em()
        .getConnection()
        .execute(`update "quote_request_items" set desired_unit_price = null where quote_request_id = ?`, [
          created.id,
        ]);

      const [item] = (await adminDetail(created.id)).items;
      expect(item?.['desiredUnitPrice']).toBeNull();
      expect(item?.['agreedUnitPrice']).toBe(9);
      expect(item?.['customerProposedUnitPrice']).toBe(8);
    });
  });
  /**
   * `specs/225-quote-decline-reasons/` T012 (admin-api.md §1, §3; FR-005, FR-020, FR-025, DR-18) — the
   * list of reasons, and a cancelled quote's reason and closer in the list, the detail and the
   * history. The list is written directly: no write route exists in this release.
   */
  describe('specs/225-quote-decline-reasons — decline reasons', () => {
    const ADMIN = { b2b_session: 'stub-admin-session' };
    const sql = (statement: string, params: unknown[] = []) => h.em().fork().getConnection().execute(statement, params);
    const listed = async (id: string) => {
      const res = await h.app.inject({ method: 'GET', url: '/api/v1/admin/quote-requests?pageSize=200', cookies: ADMIN });
      return (res.json() as { data: Array<Record<string, unknown> & { id: string }> }).data.find((row) => row.id === id);
    };
    const detail = async (id: string) =>
      ((await h.app.inject({ method: 'GET', url: `/api/v1/admin/quote-requests/${id}`, cookies: ADMIN })).json() as { data: Record<string, unknown> }).data;

    beforeAll(async () => {
      await sql(
        `insert into "quote_decline_reasons" ("id", "code", "default_name", "name", "position", "archived_at", "created_at", "updated_at") values
           ('00000000-0000-4000-8000-000000022511', 'price_too_high', 'Price too high', '{"pl":"Za wysoka cena"}', 10, null, now(), now()),
           ('00000000-0000-4000-8000-000000022512', 'old_reason', 'Old reason', '{}', 20, now(), now(), now())`,
      );
    });
    afterAll(async () => {
      await sql(`update "quote_requests" set "decline_reason_id" = null where "decline_reason_id" is not null`);
      await sql(`delete from "quote_decline_reasons"`);
    });

    it('lists every reason in the order of adding, and the active ones on request', async () => {
      const all = await h.app.inject({ method: 'GET', url: '/api/v1/admin/quote-requests/decline-reasons', cookies: ADMIN });
      expect(all.statusCode, all.body).toBe(200);
      expect((all.json() as { data: Array<{ code: string; label: string; archivedAt: string | null }> }).data.map((r) => [r.code, r.label, r.archivedAt === null])).toEqual([
        ['price_too_high', 'Price too high', true],
        ['old_reason', 'Old reason', false],
      ]);
      const active = await h.app.inject({ method: 'GET', url: '/api/v1/admin/quote-requests/decline-reasons?active=true', cookies: ADMIN });
      expect((active.json() as { data: Array<{ code: string }> }).data.map((r) => r.code)).toEqual(['price_too_high']);
    });

    it('a cancelled quote names its reason and closer in the list, the detail and the history; an open one carries neither', async () => {
      const open = await createPendingRfq();
      const closed = await createPendingRfq();
      const res = await h.app.inject({
        method: 'POST',
        url: `/api/v1/admin/quote-requests/${closed.id}/cancel`,
        cookies: ADMIN,
        payload: { reasonCode: 'price_too_high', reason: 'Volume too small' },
      });
      expect(res.statusCode, res.body).toBe(200);
      expect((res.json() as { data: Record<string, unknown> }).data).toMatchObject({
        declineReason: { code: 'price_too_high', name: 'Price too high' },
        canceledBy: 'admin',
        cancellationReason: 'Volume too small',
      });
      for (const row of [await listed(closed.id), await detail(closed.id)]) {
        expect(row).toMatchObject({ declineReason: { code: 'price_too_high', name: 'Price too high' }, canceledBy: 'admin' });
      }
      for (const row of [await listed(open.id), await detail(open.id)]) {
        expect(row).not.toHaveProperty('declineReason');
        expect(row).not.toHaveProperty('canceledBy');
      }
      const history = await h.app.inject({ method: 'GET', url: `/api/v1/admin/quote-requests/${closed.id}/history`, cookies: ADMIN });
      const entries = (history.json() as { data: { entries: Array<{ kind: string; reason: string | null; declineReason?: unknown }> } }).data.entries;
      expect(entries.find((entry) => entry.kind === 'canceled')).toMatchObject({
        reason: 'Volume too small',
        declineReason: { code: 'price_too_high', name: 'Price too high' },
      });
    });

    it("answers an operator whose saved language is Polish with the reason's Polish name, in the list, the detail and the list of reasons", async () => {
      const quote = await createPendingRfq();
      const cancelled = await h.app.inject({
        method: 'POST',
        url: `/api/v1/admin/quote-requests/${quote.id}/cancel`,
        cookies: ADMIN,
        payload: { reasonCode: 'price_too_high' },
      });
      expect(cancelled.statusCode, cancelled.body).toBe(200);
      const setLanguage = (preferredLanguage: string) =>
        h.app.inject({ method: 'PATCH', url: '/api/v1/admin/me/preferred-language', cookies: ADMIN, payload: { preferredLanguage } });
      const me = (await h.app.inject({ method: 'GET', url: '/api/v1/admin/me', cookies: ADMIN })).json() as { data?: { preferredLanguage?: string | null } };
      expect((await setLanguage('pl')).statusCode).toBe(200);
      try {
        for (const row of [await listed(quote.id), await detail(quote.id)]) {
          expect(row).toMatchObject({ declineReason: { code: 'price_too_high', name: 'Za wysoka cena' }, canceledBy: 'admin' });
        }
        const reasons = await h.app.inject({ method: 'GET', url: '/api/v1/admin/quote-requests/decline-reasons', cookies: ADMIN });
        expect((reasons.json() as { data: Array<{ code: string; label: string }> }).data.map((r) => [r.code, r.label])).toEqual([
          ['price_too_high', 'Za wysoka cena'],
          ['old_reason', 'Old reason'],
        ]);
      } finally {
        await setLanguage(me.data?.preferredLanguage ?? 'en');
      }
      // The control: the same reads in English name it by its default name.
      expect(await detail(quote.id)).toMatchObject({ declineReason: { code: 'price_too_high', name: 'Price too high' } });
    });

    it('a cancelled quote whose closer is not recorded names nobody, and no reason', async () => {
      const quote = await createPendingRfq();
      await sql(`update "quote_requests" set "status" = 'Canceled', "canceled_at" = now(), "canceled_by" = null where "id" = ?`, [quote.id]);
      for (const row of [await listed(quote.id), await detail(quote.id)]) {
        expect(row).toMatchObject({ status: 'Canceled', declineReason: null, canceledBy: null });
      }
    });
  });

  /**
   * `specs/225-quote-decline-reasons/` T022 (admin-api.md §3; FR-030, FR-034) — a quote being changed
   * in the admin list and detail, its unanswered request with comment, moment and author, and the
   * history entry; all gone from the detail once a revision answers it.
   */
  describe('specs/225-quote-decline-reasons — change requests', () => {
    const ADMIN = { b2b_session: 'stub-admin-session' };
    const CUSTOMER = { b2b_session: 'stub-customer-session' };
    const listed = async (id: string) => {
      const res = await h.app.inject({ method: 'GET', url: '/api/v1/admin/quote-requests?pageSize=200', cookies: ADMIN });
      return (res.json() as { data: Array<Record<string, unknown> & { id: string }> }).data.find((row) => row.id === id);
    };
    const detail = async (id: string) =>
      ((await h.app.inject({ method: 'GET', url: `/api/v1/admin/quote-requests/${id}`, cookies: ADMIN })).json() as { data: Record<string, unknown> }).data;

    it('beingChanged in list and detail, the request with comment, time and author, the history kind with its note; null after the answer', async () => {
      const created = await h.app.inject({
        method: 'POST',
        url: '/api/v1/admin/quote-requests',
        cookies: ADMIN,
        payload: { organizationId: TEST_ORGANIZATION_ID, customerAccountId: TEST_CUSTOMER_ID, items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1, agreedUnitPrice: 5 }] },
      });
      expect(created.statusCode, created.body).toBe(201);
      const { id } = (created.json() as { data: { id: string } }).data;
      const open = await h.app.inject({ method: 'POST', url: `/api/v1/admin/quote-requests/${id}/share`, cookies: ADMIN, payload: {} });
      expect(open.statusCode, open.body).toBe(200);
      expect(await listed(id)).toMatchObject({ beingChanged: false });
      expect(await detail(id)).toMatchObject({ beingChanged: false, changeRequest: null });

      const asked = await h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${id}/request-change`,
        cookies: CUSTOMER,
        payload: { expectedRevisionNumber: 1, comment: 'Lower the price' },
      });
      expect(asked.statusCode, asked.body).toBe(200);
      expect(await listed(id)).toMatchObject({ beingChanged: true });
      const changed = await detail(id);
      expect(changed).toMatchObject({
        beingChanged: true,
        changeRequest: { comment: 'Lower the price', requestedAt: expect.any(String), requestedBy: { displayName: expect.any(String) } },
      });
      expect(quoteRequestSchema.safeParse(changed).success).toBe(true);
      const history = await h.app.inject({ method: 'GET', url: `/api/v1/admin/quote-requests/${id}/history`, cookies: ADMIN });
      const entries = (history.json() as { data: { entries: Array<{ kind: string; note: string | null; actor: { kind: string } }> } }).data.entries;
      expect(entries.find((entry) => entry.kind === 'change_requested')).toMatchObject({ note: 'Lower the price', actor: { kind: 'customer' } });

      const revised = await h.app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/quote-requests/${id}`,
        cookies: ADMIN,
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1, agreedUnitPrice: 4 }] },
      });
      expect(revised.statusCode, revised.body).toBe(200);
      expect(await detail(id)).toMatchObject({ beingChanged: false, changeRequest: null, awaitingCustomerRevisionAcceptance: true });
      expect(await listed(id)).toMatchObject({ beingChanged: false });
    });
  });
});
