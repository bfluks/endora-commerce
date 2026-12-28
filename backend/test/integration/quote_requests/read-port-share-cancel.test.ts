import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { QuoteRequestReadPort } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { SEED_PRODUCT_101_ID } from '../../helpers/seed-catalog.js';
import { TEST_CUSTOMER_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';

const ADMIN = { b2b_session: 'stub-admin-session' };
const CUSTOMER = { b2b_session: 'stub-customer-session' };
const QR = '/api/v1/admin/quote-requests';

/**
 * `specs/209-quote-led-crm/` T017 — the read port answers when an operator shared a quote
 * (`sharedAt`) and who cancelled it (`canceledBy`, from the cancellation's history entry): the
 * customer's rejection reads `customer`; an operator's cancel reads `admin`, of a shared quote
 * and of an unshared draft alike; a quote not cancelled reads `null`. `findById`,
 * `findByBusinessId` and `findByIds` answer alike.
 */
describe('quote request read port — sharedAt and canceledBy', () => {
  let h: BackendServerHandle;
  const readPort = () => h.container.resolve('quoteRequestReadPort') as QuoteRequestReadPort;

  async function draft(): Promise<string> {
    const res = await h.app.inject({
      method: 'POST',
      url: QR,
      cookies: ADMIN,
      payload: {
        organizationId: TEST_ORGANIZATION_ID,
        customerAccountId: TEST_CUSTOMER_ID,
        items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1, agreedUnitPrice: 9 }],
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    return (res.json() as { data: { id: string } }).data.id;
  }

  async function share(id: string): Promise<void> {
    const res = await h.app.inject({ method: 'POST', url: `${QR}/${id}/share`, cookies: ADMIN });
    expect(res.statusCode, res.body).toBe(200);
  }

  async function adminCancel(id: string): Promise<void> {
    const res = await h.app.inject({ method: 'POST', url: `${QR}/${id}/cancel`, cookies: ADMIN, payload: {} });
    expect(res.statusCode, res.body).toBe(200);
  }

  async function customerReject(id: string): Promise<void> {
    const detail = await h.app.inject({ method: 'GET', url: `/api/v1/quote-requests/${id}`, cookies: CUSTOMER });
    expect(detail.statusCode, detail.body).toBe(200);
    const revision = (detail.json() as { data: { currentRevisionNumber: number } }).data.currentRevisionNumber;
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/quote-requests/${id}/reject-revision`,
      cookies: CUSTOMER,
      payload: { expectedRevisionNumber: revision },
    });
    expect(res.statusCode, res.body).toBe(200);
  }

  async function expectAllReads(id: string, expected: { sharedAt: 'set' | null; canceledBy: 'customer' | 'admin' | null }) {
    const byId = await readPort().findById(id);
    expect(byId).not.toBeNull();
    const byBusinessId = await readPort().findByBusinessId(byId!.businessId);
    const [byIds] = await readPort().findByIds([id]);
    for (const record of [byId, byBusinessId, byIds]) {
      expect(record?.canceledBy).toBe(expected.canceledBy);
      if (expected.sharedAt === null) expect(record?.sharedAt).toBeNull();
      else expect(record?.sharedAt).toBeInstanceOf(Date);
    }
  }

  beforeAll(async () => {
    h = await setupBackendServer();
  }, 120_000);

  afterAll(async () => {
    await teardownBackendServer(h);
  });

  it('a shared quote the customer rejects reads canceledBy customer', async () => {
    const id = await draft();
    await share(id);
    await customerReject(id);
    await expectAllReads(id, { sharedAt: 'set', canceledBy: 'customer' });
  });

  it('a shared quote an operator cancels reads canceledBy admin', async () => {
    const id = await draft();
    await share(id);
    await adminCancel(id);
    await expectAllReads(id, { sharedAt: 'set', canceledBy: 'admin' });
  });

  it('an unshared draft an operator cancels reads canceledBy admin and no sharedAt', async () => {
    const id = await draft();
    await adminCancel(id);
    await expectAllReads(id, { sharedAt: null, canceledBy: 'admin' });
  });

  it('a quote not cancelled reads canceledBy null', async () => {
    const unshared = await draft();
    await expectAllReads(unshared, { sharedAt: null, canceledBy: null });
    const shared = await draft();
    await share(shared);
    await expectAllReads(shared, { sharedAt: 'set', canceledBy: null });
  });
  /**
   * `specs/225-quote-decline-reasons/` T012 (events-and-ports.md §1, §2; FR-023) — the record names
   * the reason with every name, and `rfq.canceled.v1` carries its code beside the comment, from both
   * emitters; `null` without one.
   */
  it('a decline and a cancel with a reason: the record names it, rfq.canceled.v1 carries its code; without one, null', async () => {
    const sql = (statement: string, params: unknown[] = []) => h.em().fork().getConnection().execute(statement, params);
    await sql(
      `insert into "quote_decline_reasons" ("id", "code", "default_name", "name", "position", "created_at", "updated_at")
       values ('00000000-0000-4000-8000-000000022521', 'price_too_high', 'Price too high', '{"pl":"Za wysoka cena"}', 10, now(), now())`,
    );
    const emitted: Array<{ rfqId: string; reason: string | null; reasonCode: string | null }> = [];
    const off = h.eventBus.on('rfq.canceled.v1' as never, (event: unknown) => {
      emitted.push(event as (typeof emitted)[number]);
    });
    try {
      const declined = await draft();
      await share(declined);
      const detail = await h.app.inject({ method: 'GET', url: `/api/v1/quote-requests/${declined}`, cookies: CUSTOMER });
      const revision = (detail.json() as { data: { currentRevisionNumber: number } }).data.currentRevisionNumber;
      const res = await h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${declined}/reject-revision`,
        cookies: CUSTOMER,
        payload: { expectedRevisionNumber: revision, reasonCode: 'price_too_high', reason: 'Too dear' },
      });
      expect(res.statusCode, res.body).toBe(200);
      const cancelled = await draft();
      await share(cancelled);
      const canceledRes = await h.app.inject({ method: 'POST', url: `${QR}/${cancelled}/cancel`, cookies: ADMIN, payload: { reasonCode: 'price_too_high' } });
      expect(canceledRes.statusCode, canceledRes.body).toBe(200);
      const plain = await draft();
      await adminCancel(plain);

      const reason = { code: 'price_too_high', defaultName: 'Price too high', name: { pl: 'Za wysoka cena' } };
      expect(await readPort().findById(declined)).toMatchObject({ canceledBy: 'customer', declineReason: reason });
      expect(await readPort().findById(cancelled)).toMatchObject({ canceledBy: 'admin', declineReason: reason });
      expect(await readPort().findById(plain)).toMatchObject({ canceledBy: 'admin', declineReason: null });
      await vi.waitFor(() => expect(emitted).toHaveLength(3));
      expect(emitted.map(({ rfqId, reason: comment, reasonCode }) => ({ rfqId, comment, reasonCode }))).toEqual([
        { rfqId: declined, comment: 'Too dear', reasonCode: 'price_too_high' },
        { rfqId: cancelled, comment: null, reasonCode: 'price_too_high' },
        { rfqId: plain, comment: null, reasonCode: null },
      ]);
    } finally {
      off?.();
      await sql(`update "quote_requests" set "decline_reason_id" = null where "decline_reason_id" is not null`);
      await sql(`delete from "quote_decline_reasons"`);
    }
  });
});
