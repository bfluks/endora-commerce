import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  setupBackendServer,
  teardownBackendServer,
  type BackendServerHandle,
} from '../../helpers/test-server.js';
import { SEED_PRODUCT_101_ID, SEED_PRODUCT_102_ID } from '../../helpers/seed-catalog.js';
import { seedCustomFieldAudienceCases } from '../../helpers/custom-field-audience.js';
import { adminUserIdKeys, deepStrict, disagreements, keyPaths } from '../../helpers/strict-schema.js';
import { customerQuoteRequestListResponseSchema, quoteRequestSchema } from '@endora-commerce/contracts';
import {
  OTHER_TEST_CUSTOMER_ID,
  OTHER_TEST_ORGANIZATION_ID,
  TEST_ADMIN_ID,
  TEST_CUSTOMER_ID,
  TEST_ORGANIZATION_ID,
} from '../../helpers/test-actors.js';
import { seedCartOrganization, type CartFixtureOrganization } from '../../helpers/cart-approval-roles.js';
import { seedOtherTestCustomer } from '../../helpers/seed-organizations.js';
import { markUnsharedForTest, shareQuoteRequestForTest } from '../../helpers/quote-request-share.js';

/**
 * T026 — Customer-facing Quote Requests routes.
 *
 * Covers create + submit, list, get, resubmit. The accept-revision /
 * reject-revision paths are exercised by the negotiation-loop
 * integration test (T046, US3).
 */
describe('Customer Quote Requests routes (US1)', () => {
  let h: BackendServerHandle;
  let createdRfqId: string;

  beforeAll(async () => {
    h = await setupBackendServer();
  });

  afterAll(async () => {
    await teardownBackendServer(h);
  });

  it('creates a Pending Quote Request with one line item', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v1/quote-requests',
      cookies: { b2b_session: 'stub-customer-session' },
      payload: {
        headerNote: 'Could you match the X price?',
        items: [
          { productId: SEED_PRODUCT_101_ID, quantity: 50, desiredUnitPrice: 8.0 },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      data: {
        id: string;
        status: string;
        items: Array<{ productId: string; quantity: number; desiredUnitPrice: number | null }>;
        events: Array<{ eventType: string }>;
      };
    };
    expect(body.data.status).toBe('Pending');
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0]?.productId).toBe(SEED_PRODUCT_101_ID);
    expect(body.data.items[0]?.quantity).toBe(50);
    expect(body.data.items[0]?.desiredUnitPrice).toBe(8);
    expect(body.data.events.map((e) => e.eventType)).toEqual(['created', 'submitted']);
    createdRfqId = body.data.id;
    expect(adminUserIdKeys(body)).toEqual([]);
    expect(disagreements(deepStrict(quoteRequestSchema), body.data)).toEqual([]);
  });

  it('lists the Quote Request in the customer view', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/v1/quote-requests',
      cookies: { b2b_session: 'stub-customer-session' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      data: Array<{ id: string; status: string; lineCount: number }>;
    };
    expect(body.data.find((r) => r.id === createdRfqId)).toBeTruthy();
  });

  it('returns the detail with no comparison block while Pending without revisions', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/quote-requests/${createdRfqId}`,
      cookies: { b2b_session: 'stub-customer-session' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      data: {
        id: string;
        status: string;
        awaitingCustomerRevisionAcceptance: boolean;
        comparisonAgainstLastSeen: unknown;
      };
    };
    expect(body.data.id).toBe(createdRfqId);
    expect(body.data.awaitingCustomerRevisionAcceptance).toBe(false);
    expect(body.data.comparisonAgainstLastSeen).toBeNull();
  });

  it('answers the customer only customer-visible custom-field values; the administrator reads all', async () => {
    const audience = await seedCustomFieldAudienceCases(h, 'quote_request', createdRfqId);

    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/quote-requests/${createdRfqId}`,
      cookies: { b2b_session: 'stub-customer-session' },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { data: { customFieldValues: unknown } }).data.customFieldValues).toEqual(
      audience.customerVisible,
    );
    for (const key of [audience.internalKey, audience.implicitKey, audience.orphanKey]) {
      expect(res.body).not.toContain(key);
    }

    // The customer list is a summary and carries no custom-field values at all.
    const list = await h.app.inject({
      method: 'GET',
      url: '/api/v1/quote-requests',
      cookies: { b2b_session: 'stub-customer-session' },
    });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain(audience.visibleKey);
    expect(list.body).not.toContain(audience.internalKey);

    const admin = await h.app.inject({
      method: 'GET',
      url: `/api/v1/admin/quote-requests/${createdRfqId}`,
      cookies: { b2b_session: 'stub-admin-session' },
    });
    expect(admin.statusCode).toBe(200);
    expect((admin.json() as { data: { customFieldValues: unknown } }).data.customFieldValues).toEqual(
      audience.stored,
    );
  });

  it('answers the customer no administrator identifier; the administrator reads them', async () => {
    // A quote an administrator created, is assigned to, and has acted on.
    const conn = h.em().getConnection();
    await conn.execute(
      `update "quote_requests" set created_by_admin_user_id = ?, assigned_admin_user_id = ? where id = ?`,
      [TEST_ADMIN_ID, TEST_ADMIN_ID, createdRfqId],
    );
    await conn.execute(
      `update "quote_request_events" set actor_admin_user_id = ?, actor_customer_account_id = null where quote_request_id = ?`,
      [TEST_ADMIN_ID, createdRfqId],
    );

    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/quote-requests/${createdRfqId}`,
      cookies: { b2b_session: 'stub-customer-session' },
    });
    expect(res.statusCode).toBe(200);
    const detail = (res.json() as { data: unknown }).data;
    expect(adminUserIdKeys(detail)).toEqual([]);
    expect(res.body).not.toContain(TEST_ADMIN_ID);
    expect(disagreements(deepStrict(quoteRequestSchema), detail)).toEqual([]);

    const list = await h.app.inject({
      method: 'GET',
      url: '/api/v1/quote-requests',
      cookies: { b2b_session: 'stub-customer-session' },
    });
    expect(adminUserIdKeys(list.json())).toEqual([]);
    expect(list.body).not.toContain(TEST_ADMIN_ID);

    const admin = await h.app.inject({
      method: 'GET',
      url: `/api/v1/admin/quote-requests/${createdRfqId}`,
      cookies: { b2b_session: 'stub-admin-session' },
    });
    expect(admin.statusCode).toBe(200);
    const adminDetail = (
      admin.json() as {
        data: {
          createdByAdminUserId: string | null;
          assignedAdminUserId: string | null;
          events: Array<{ actorAdminUserId: string | null }>;
        };
      }
    ).data;
    expect(adminDetail.createdByAdminUserId).toBe(TEST_ADMIN_ID);
    expect(adminDetail.assignedAdminUserId).toBe(TEST_ADMIN_ID);
    expect(adminDetail.events.every((e) => e.actorAdminUserId === TEST_ADMIN_ID)).toBe(true);
  });

  it('rejects a draft body without items (FR-021)', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v1/quote-requests',
      cookies: { b2b_session: 'stub-customer-session' },
      payload: { items: [] },
    });
    expect(res.statusCode).toBe(400);
  });

  it('resubmits an existing RFQ as a fresh Pending RFQ', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/quote-requests/${createdRfqId}/resubmit`,
      cookies: { b2b_session: 'stub-customer-session' },
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      data: {
        id: string;
        status: string;
        items: Array<{ productId: string; desiredUnitPrice: number | null }>;
        events: Array<{ eventType: string; payload: Record<string, unknown> }>;
      };
    };
    expect(body.data.id).not.toBe(createdRfqId);
    expect(body.data.status).toBe('Pending');
    // The new request draws its number from the business-id generator like any
    // other, never the entity's `QR-<uuid>` placeholder.
    const created = await h.app.inject({
      method: 'GET',
      url: `/api/v1/quote-requests/${createdRfqId}`,
      cookies: { b2b_session: 'stub-customer-session' },
    });
    const createdNumber = (created.json() as { data: { businessId: string } }).data.businessId;
    const resubmittedNumber = (body.data as unknown as { businessId: string }).businessId;
    expect(resubmittedNumber).not.toMatch(/^QR-[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(resubmittedNumber).not.toBe(createdNumber);
    expect(resubmittedNumber.length).toBe(createdNumber.length);
    expect(body.data.items[0]?.productId).toBe(SEED_PRODUCT_101_ID);
    // Resubmit pre-fills at the customer's current price list — desiredUnitPrice
    // is intentionally cleared, not carried over from the source.
    expect(body.data.items[0]?.desiredUnitPrice).toBeNull();
    const types = body.data.events.map((e) => e.eventType);
    expect(types).toContain('re-submitted');
    // The source quote carries administrator ids by now; the reply to the customer names none.
    expect(adminUserIdKeys(body)).toEqual([]);
    expect(res.body).not.toContain(TEST_ADMIN_ID);
  });

  it('returns 404 for a Quote Request belonging to a different customer', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/v1/quote-requests/00000000-0000-4000-8000-00000000ffff',
      cookies: { b2b_session: 'stub-customer-session' },
    });
    expect(res.statusCode).toBe(404);
  });
  /**
   * Feature 146, T042 / threat model T7 / FR-019 — the customer surface carries
   * none of the admin-only keys anywhere: not on items, not on `events[]`, not
   * inside any `events[].payload` (a key that reaches a stored payload is
   * dropped by the allow-list, not passed through), and not in what create and
   * modify emit towards the customer's notifications and e-mail.
   */
  it('146 — answers the customer no referencePrice, customerProposedUnitPrice or actorAdminUserId anywhere', async () => {
    const FORBIDDEN = ['referencePrice', 'customerProposedUnitPrice', 'actorAdminUserId', 'salesChannelId'];
    const emitted: unknown[] = [];
    const offs = ['rfq.created.v1', 'rfq.modified.v1'].map((name) =>
      h.eventBus.on(name as never, (event: unknown) => {
        emitted.push(event);
      }),
    );
    try {
      const created = await h.app.inject({
        method: 'POST',
        url: '/api/v1/quote-requests',
        cookies: { b2b_session: 'stub-customer-session' },
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 3, desiredUnitPrice: 7 }] },
      });
      expect(created.statusCode, created.body).toBe(201);
      const { id, version } = (created.json() as { data: { id: string; version: number } }).data;
      expect(keyPaths(created.json(), FORBIDDEN)).toEqual([]);

      const conn = h.em().getConnection();
      await conn.execute(
        `update "quote_request_items" set reference_unit_price = ?, reference_currency = ?, ` +
          `reference_captured_at = now() where quote_request_id = ?`,
        ['10.00', 'PLN', id],
      );

      const modified = await h.app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/quote-requests/${id}`,
        cookies: { b2b_session: 'stub-admin-session' },
        headers: { 'if-match': `"${version}"` },
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 3, agreedUnitPrice: 9 }] },
      });
      expect(modified.statusCode, modified.body).toBe(200);
      // The admin reply carries them — the customer one below must not.
      expect(keyPaths(modified.json(), ['referencePrice', 'customerProposedUnitPrice']).length).toBeGreaterThan(0);

      // A stored payload that somehow holds admin-only keys — top level and
      // inside a diff entry — is not passed through to the customer.
      await conn.execute(
        `update "quote_request_events" set payload = payload || ?::jsonb where quote_request_id = ?`,
        [
          JSON.stringify({ referencePrice: 10, customerProposedUnitPrice: 7, actorAdminUserId: TEST_ADMIN_ID }),
          id,
        ],
      );
      await conn.execute(
        `update "quote_request_events" set payload = jsonb_set(payload, '{diff,0,referencePrice}', '10'::jsonb) ` +
          `where quote_request_id = ? and event_type = 'modified' and jsonb_array_length(payload->'diff') > 0`,
        [id],
      );

      const detail = await h.app.inject({
        method: 'GET',
        url: `/api/v1/quote-requests/${id}`,
        cookies: { b2b_session: 'stub-customer-session' },
      });
      expect(detail.statusCode, detail.body).toBe(200);
      const body = detail.json() as {
        data: { events: Array<{ eventType: string; payload: Record<string, unknown> }> };
      };
      expect(keyPaths(body, FORBIDDEN)).toEqual([]);
      expect(detail.body).not.toContain(TEST_ADMIN_ID);
      // What the storefront branches on survives the allow-list.
      const modifiedEvent = body.data.events.find((e) => e.eventType === 'modified');
      expect(modifiedEvent?.payload['type']).toBe('modified');
      expect(Array.isArray(modifiedEvent?.payload['diff'])).toBe(true);
      expect(disagreements(deepStrict(quoteRequestSchema), body.data)).toEqual([]);

      const list = await h.app.inject({
        method: 'GET',
        url: '/api/v1/quote-requests',
        cookies: { b2b_session: 'stub-customer-session' },
      });
      expect(list.statusCode).toBe(200);
      expect(keyPaths(list.json(), FORBIDDEN)).toEqual([]);

      // Notifications and e-mail: the bus announcements of create and modify,
      // and the customer's notification rows, name none of the keys.
      await vi.waitFor(() => expect(emitted.length).toBeGreaterThanOrEqual(2), { timeout: 10_000, interval: 20 });
      expect(keyPaths(emitted, FORBIDDEN)).toEqual([]);
      const rows = (await conn.execute(
        `select * from "quote_request_notifications" where quote_request_id = ?`,
        [id],
      )) as Array<Record<string, unknown>>;
      expect(rows.length).toBeGreaterThan(0);
      expect(keyPaths(rows, FORBIDDEN)).toEqual([]);
      expect(JSON.stringify(rows)).not.toMatch(/reference_?price|customer_?proposed/i);
    } finally {
      for (const off of offs) off();
    }
  });

  /**
   * Feature 146, Phase 8 (research R7; coordinator ruling) — a revision that
   * changes the validity records `payload.validity`, and the customer reads it:
   * it is the expiry date the customer already sees. It is the **only** key
   * the allow-list gained — the payload of a `modified` event still carries
   * nothing else beside `type` and `diff`.
   */
  it('146 — a modified event answers the customer `validity` and no other new payload key', async () => {
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/v1/quote-requests',
      cookies: { b2b_session: 'stub-customer-session' },
      payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 2 }] },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id, version } = (created.json() as { data: { id: string; version: number } }).data;
    const modified = await h.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/quote-requests/${id}`,
      cookies: { b2b_session: 'stub-admin-session' },
      headers: { 'if-match': `"${version}"` },
      payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 2, agreedUnitPrice: 9 }], expiresInDays: 12 },
    });
    expect(modified.statusCode, modified.body).toBe(200);

    const detail = await h.app.inject({
      method: 'GET',
      url: `/api/v1/quote-requests/${id}`,
      cookies: { b2b_session: 'stub-customer-session' },
    });
    expect(detail.statusCode, detail.body).toBe(200);
    const events = (detail.json() as {
      data: { expiresAt: string | null; events: Array<{ eventType: string; payload: Record<string, unknown> }> };
    }).data;
    const event = events.events.find((e) => e.eventType === 'modified');
    expect(Object.keys(event?.payload ?? {}).sort()).toEqual(['diff', 'type', 'validity']);
    expect(Object.keys(event?.payload['validity'] as object).sort()).toEqual(['after', 'before']);
    expect((event?.payload['validity'] as { after: string }).after).toBe(events.expiresAt);
    expect(adminUserIdKeys(detail.json())).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // Feature 159 — line groups as the customer sees them (T036)
  // ---------------------------------------------------------------------------

  describe('159 — line groups', () => {
    const CUSTOMER = { b2b_session: 'stub-customer-session' };
    const ADMIN = { b2b_session: 'stub-admin-session' };

    interface Reply {
      id: string;
      version: number;
      status: string;
      currentRevisionNumber: number;
      itemGroups: Array<{ id: string; name: string; position: number }>;
      items: Array<{ id: string; productId: string; groupId: string | null; position: number }>;
      comparisonAgainstLastSeen: { diff: Array<Record<string, unknown>> } | null;
    }

    async function raise(): Promise<Reply> {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/quote-requests',
        cookies: CUSTOMER,
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 2 }, { productId: SEED_PRODUCT_102_ID, quantity: 1 }] },
      });
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { data: Reply }).data;
    }

    /** A representative prices both lines, groups the second, and keeps an empty group. */
    async function regroup(quote: Reply): Promise<Reply> {
      const res = await h.app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/quote-requests/${quote.id}`,
        cookies: ADMIN,
        headers: { 'if-match': `"${quote.version}"` },
        payload: {
          groups: [
            { key: 'hall', name: 'Hall A' },
            { key: 'spare', name: 'Spare' },
          ],
          items: [
            { productId: SEED_PRODUCT_102_ID, quantity: 1, agreedUnitPrice: 5, groupKey: 'hall' },
            { productId: SEED_PRODUCT_101_ID, quantity: 2, agreedUnitPrice: 9, groupKey: null },
          ],
        },
      });
      expect(res.statusCode, res.body).toBe(200);
      return (res.json() as { data: Reply }).data;
    }

    const customerRead = async (id: string): Promise<Reply> => {
      const res = await h.app.inject({ method: 'GET', url: `/api/v1/quote-requests/${id}`, cookies: CUSTOMER });
      expect(res.statusCode, res.body).toBe(200);
      return (res.json() as { data: Reply }).data;
    };

    it('answers the customer only the groups holding a line, the lines in display order, and a bare grouping notice', async () => {
      const quote = await raise();
      const admin = await regroup(quote);
      expect(admin.itemGroups.map((group) => group.name)).toEqual(['Hall A', 'Spare']);

      const reply = await customerRead(quote.id);
      expect(reply.itemGroups.map((group) => group.name)).toEqual(['Hall A']);
      expect(JSON.stringify(reply)).not.toContain('Spare');
      expect(reply.items.map((item) => [item.productId, item.groupId === reply.itemGroups[0]!.id, item.position])).toEqual([
        [SEED_PRODUCT_102_ID, true, 0],
        [SEED_PRODUCT_101_ID, false, 0],
      ]);
      const grouping = reply.comparisonAgainstLastSeen?.diff.filter((entry) => entry['kind'] === 'grouping') ?? [];
      expect(grouping).toEqual([{ kind: 'grouping' }]);
      // The stored `modified` event carries the same bare entry.
      const event = (reply as unknown as { events: Array<{ eventType: string; payload: { diff?: unknown[] } }> }).events.find(
        (e) => e.eventType === 'modified',
      );
      expect(event?.payload.diff).toContainEqual({ kind: 'grouping' });
      expect(disagreements(deepStrict(quoteRequestSchema), reply)).toEqual([]);
    });

    it('accepting a revision that regrouped the lines works as any other (FR-024)', async () => {
      const quote = await raise();
      const admin = await regroup(quote);
      const res = await h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${quote.id}/accept-revision`,
        cookies: CUSTOMER,
        payload: { expectedRevisionNumber: admin.currentRevisionNumber },
      });
      expect(res.statusCode, res.body).toBe(200);
      expect((res.json() as { data: Reply }).data.status).toBe('Approved');
    });

    it('takes no grouping from a customer: PATCH with groups is refused (400), a groupKey and a create body’s groups are dropped (FR-025, SC-007)', async () => {
      const created = await h.app.inject({
        method: 'POST',
        url: '/api/v1/quote-requests',
        cookies: CUSTOMER,
        payload: {
          groups: [{ key: 'mine', name: 'Mine' }],
          items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1, groupKey: 'mine' }],
        },
      });
      expect(created.statusCode, created.body).toBe(201);
      const quote = (created.json() as { data: Reply }).data;
      expect(quote.itemGroups).toEqual([]);
      expect(quote.items.map((item) => item.groupId)).toEqual([null]);

      const refused = await h.app.inject({
        method: 'PATCH',
        url: `/api/v1/quote-requests/${quote.id}`,
        cookies: CUSTOMER,
        payload: { groups: [{ key: 'mine', name: 'Mine' }], items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1, groupKey: 'mine' }] },
      });
      expect(refused.statusCode, refused.body).toBe(400);
      const rows = await h.em().getConnection().execute<Array<{ count: string }>>(
        `select count(*)::text as "count" from "quote_request_item_groups" where "quote_request_id" = ?`,
        [quote.id],
      );
      expect(rows).toEqual([{ count: '0' }]);
    });

    it('a resubmission copies no group (FR-026)', async () => {
      const quote = await raise();
      const admin = await regroup(quote);
      const rejected = await h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${quote.id}/reject-revision`,
        cookies: CUSTOMER,
        payload: { expectedRevisionNumber: admin.currentRevisionNumber },
      });
      expect(rejected.statusCode, rejected.body).toBe(200);
      const res = await h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${quote.id}/resubmit`,
        cookies: CUSTOMER,
        payload: {},
      });
      expect(res.statusCode, res.body).toBe(201);
      const copy = (res.json() as { data: Reply }).data;
      expect(copy.id).not.toBe(quote.id);
      expect(copy.itemGroups).toEqual([]);
      expect(copy.items.map((item) => item.groupId)).toEqual([null, null]);
      // In the order the buyer was shown: the grouped line first.
      expect(copy.items.map((item) => item.productId)).toEqual([SEED_PRODUCT_102_ID, SEED_PRODUCT_101_ID]);
    });
  });

  /**
   * `specs/225-quote-decline-reasons/` (FR-038 – FR-040, FR-064, SC-004, R-12) — the optional
   * `section` of the customer list. A buyer of a fresh Organization, so that the counts are exact:
   * one quote per status, beside an unshared quote of theirs and a colleague's quote, neither of
   * which they may see and so neither of which may be counted.
   */
  describe('225 — Current and Closed sections', () => {
    type Listed = { data: Array<{ id: string; status: string }>; counts?: { current: number; closed: number } };
    const STATUSES = ['Created from admin', 'Pending', 'Canceled', 'Approved', 'Completed', 'Expired', 'Superseded'];
    const CLOSED = new Set(['Canceled', 'Expired', 'Superseded']);
    let org: CartFixtureOrganization;
    const statusById = new Map<string, string>();
    let colleagueQuoteId: string;

    const raiseAs = async (cookie: string, status: string): Promise<string> => {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/quote-requests',
        cookies: { b2b_session: cookie },
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1 }] },
      });
      expect(res.statusCode, res.body).toBe(201);
      const id = (res.json() as { data: { id: string } }).data.id;
      await h.em().getConnection().execute(`update "quote_requests" set "status" = ? where "id" = ?`, [status, id]);
      return id;
    };
    const list = async (cookie: string, query = '') =>
      h.app.inject({ method: 'GET', url: `/api/v1/quote-requests${query}`, cookies: { b2b_session: cookie } });

    beforeAll(async () => {
      org = await seedCartOrganization(h, { label: '225 sections', members: { Buyer: 'member', Colleague: 'member', Administrator: 'administrator' }, channels: ['default'] });
      const buyer = org.actors.Buyer!.cookie;
      for (const status of STATUSES) statusById.set(await raiseAs(buyer, status), status);
      // Would be counted as current if the counts read past the sharing rule.
      await markUnsharedForTest(h.em(), await raiseAs(buyer, 'Pending'));
      // Would be counted as closed if the counts read past the account rule.
      colleagueQuoteId = await raiseAs(org.actors.Colleague!.cookie, 'Canceled');
    });

    afterAll(() => org.release());

    it('puts every status in exactly one section, Completed among the current, and counts only what the buyer may see', async () => {
      const buyer = org.actors.Buyer!.cookie;
      const all = (await list(buyer)).json() as Listed;
      for (const section of ['current', 'closed'] as const) {
        const res = await list(buyer, `?section=${section}`);
        expect(res.statusCode, res.body).toBe(200);
        const body = res.json() as Listed;
        const expected = all.data.filter((row) => CLOSED.has(row.status) === (section === 'closed')).map((row) => row.id);
        expect(body.data.map((row) => row.id)).toEqual(expected);
        expect(body.counts).toEqual({ current: 4, closed: 3 });
        // The published reply schema describes all that is sent.
        expect(disagreements(deepStrict(customerQuoteRequestListResponseSchema), body)).toEqual([]);
      }
      expect(new Map(all.data.map((row) => [row.id, row.status]))).toEqual(statusById);
    });

    it("counts the colleague's own quote for the colleague, the positive control of the account rule", async () => {
      const res = await list(org.actors.Colleague!.cookie, '?section=closed');
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json() as Listed;
      expect(body.data.map((row) => row.id)).toEqual([colleagueQuoteId]);
      expect(body.counts).toEqual({ current: 0, closed: 1 });
    });

    it("lists and counts every member's shared quotes for an administrator of the Organization", async () => {
      const res = await list(org.actors.Administrator!.cookie, '?section=closed');
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json() as Listed;
      expect(body.data.map((row) => row.id)).toContain(colleagueQuoteId);
      expect(body.data).toHaveLength(4);
      expect(body.counts).toEqual({ current: 4, closed: 4 });
    });

    it('answers without a section exactly as before: every visible quote, closed ones included, and no counts', async () => {
      const res = await list(org.actors.Buyer!.cookie);
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json() as Listed & Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(['data', 'pagination']);
      expect(body.pagination).toEqual({ limit: 50, nextCursor: null, hasMore: false });
      expect(body.data.map((row) => row.status).sort()).toEqual([...STATUSES].sort());
    });

    it('refuses an unknown section with 400 VALIDATION_FAILED', async () => {
      const res = await list(org.actors.Buyer!.cookie, '?section=archived');
      expect(res.statusCode, res.body).toBe(400);
      expect((res.json() as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
    });
  });

  /**
   * `specs/225-quote-decline-reasons/` T012 (customer-api.md §1, §5; FR-005, FR-021, FR-064) — the
   * reasons a signed-in customer is offered, and a declined quote's reason and closer. No write route
   * exists in this release, so the list is written directly.
   */
  describe('specs/225-quote-decline-reasons — decline reasons', () => {
    const CUSTOMER = { b2b_session: 'stub-customer-session' };
    const sql = (statement: string, params: unknown[] = []) => h.em().fork().getConnection().execute(statement, params);
    const reasonRow = (id: string, code: string, defaultName: string, name: Record<string, string>, position: number, archived = false) =>
      sql(
        `insert into "quote_decline_reasons" ("id", "code", "default_name", "name", "position", "archived_at", "created_at", "updated_at")
         values (?, ?, ?, ?::jsonb, ?, ${archived ? 'now()' : 'null'}, now(), now())`,
        [id, code, defaultName, JSON.stringify(name), position],
      );

    beforeAll(async () => {
      await reasonRow('00000000-0000-4000-8000-000000022501', 'price_too_high', 'Price too high', { pl: 'Za wysoka cena' }, 10);
      await reasonRow('00000000-0000-4000-8000-000000022502', 'old_reason', 'Old reason', {}, 20, true);
      await reasonRow('00000000-0000-4000-8000-000000022503', 'delivery_time', 'Delivery time', { en: 'Lead time' }, 30);
    });
    afterAll(async () => {
      await sql(`update "quote_requests" set "decline_reason_id" = null where "decline_reason_id" is not null`);
      await sql(`delete from "quote_decline_reasons"`);
    });

    it('offers a signed-in customer the active reasons in list order, named in their language or by the default name', async () => {
      const list = (headers: Record<string, string>) =>
        h.app.inject({ method: 'GET', url: '/api/v1/quote-requests/decline-reasons', cookies: CUSTOMER, headers });
      const en = await list({ 'accept-language': 'en' });
      expect(en.statusCode, en.body).toBe(200);
      expect(en.json()).toEqual({
        data: [
          { code: 'price_too_high', name: 'Price too high' },
          { code: 'delivery_time', name: 'Lead time' },
        ],
      });
      expect((await list({ 'accept-language': 'pl' })).json()).toEqual({
        data: [
          { code: 'price_too_high', name: 'Za wysoka cena' },
          { code: 'delivery_time', name: 'Delivery time' },
        ],
      });
      const anonymous = await h.app.inject({ method: 'GET', url: '/api/v1/quote-requests/decline-reasons' });
      expect(anonymous.statusCode).toBe(401);
    });

    it("a declined quote names its reason and its closer, the entry its reason; an open one carries neither", async () => {
      const created = await h.app.inject({
        method: 'POST',
        url: '/api/v1/quote-requests',
        cookies: CUSTOMER,
        payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1 }] },
      });
      expect(created.statusCode, created.body).toBe(201);
      const open = (created.json() as { data: Record<string, unknown> & { id: string; currentRevisionNumber: number } }).data;
      expect(open).not.toHaveProperty('declineReason');
      expect(open).not.toHaveProperty('canceledBy');

      const declined = await h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${open.id}/reject-revision`,
        cookies: CUSTOMER,
        headers: { 'accept-language': 'pl' },
        payload: { expectedRevisionNumber: open.currentRevisionNumber, reasonCode: 'price_too_high', reason: 'Too dear' },
      });
      expect(declined.statusCode, declined.body).toBe(200);
      const detail = await h.app.inject({ method: 'GET', url: `/api/v1/quote-requests/${open.id}`, cookies: CUSTOMER, headers: { 'accept-language': 'pl' } });
      const body = (detail.json() as { data: { declineReason: unknown; canceledBy: unknown; cancellationReason: unknown; events: Array<{ eventType: string; payload: Record<string, unknown> }> } }).data;
      expect(body).toMatchObject({
        declineReason: { code: 'price_too_high', name: 'Za wysoka cena' },
        canceledBy: 'customer',
        cancellationReason: 'Too dear',
      });
      const canceled = body.events.find((event) => event.eventType === 'canceled');
      expect(canceled?.payload).toMatchObject({ declineReason: { code: 'price_too_high', name: 'Za wysoka cena' }, reason: 'Too dear' });
      expect(canceled?.payload).not.toHaveProperty('declineReasonCode');
      expect(JSON.stringify(body)).not.toContain('00000000-0000-4000-8000-000000022501');
      expect(quoteRequestSchema.safeParse(body).success).toBe(true);
    });

    it("the customer's list names a declined quote's reason in their language and its closer; an open row carries neither", async () => {
      const create = async () => {
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/v1/quote-requests',
          cookies: CUSTOMER,
          payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1 }] },
        });
        expect(res.statusCode, res.body).toBe(201);
        return (res.json() as { data: { id: string; currentRevisionNumber: number } }).data;
      };
      const open = await create();
      const declined = await create();
      const rejected = await h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${declined.id}/reject-revision`,
        cookies: CUSTOMER,
        payload: { expectedRevisionNumber: declined.currentRevisionNumber, reasonCode: 'price_too_high' },
      });
      expect(rejected.statusCode, rejected.body).toBe(200);

      const list = await h.app.inject({ method: 'GET', url: '/api/v1/quote-requests', cookies: CUSTOMER, headers: { 'accept-language': 'pl' } });
      expect(list.statusCode, list.body).toBe(200);
      const rows = (list.json() as { data: Array<Record<string, unknown> & { id: string }> }).data;
      expect(rows.find((row) => row.id === declined.id)).toMatchObject({
        status: 'Canceled',
        declineReason: { code: 'price_too_high', name: 'Za wysoka cena' },
        canceledBy: 'customer',
      });
      const openRow = rows.find((row) => row.id === open.id);
      expect(openRow).toBeDefined();
      expect(openRow).not.toHaveProperty('declineReason');
      expect(openRow).not.toHaveProperty('canceledBy');
      expect(list.body).not.toContain('00000000-0000-4000-8000-000000022501');
    });

    /** T036 (FR-010, FR-065, research R-03, R-05) — the customer's reject route requires a reason. */
    describe('a reason is required while one is active', () => {
      const raise = async () => {
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/v1/quote-requests',
          cookies: CUSTOMER,
          payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1 }] },
        });
        expect(res.statusCode, res.body).toBe(201);
        return (res.json() as { data: { id: string; currentRevisionNumber: number } }).data;
      };
      const reject = (id: string, payload: Record<string, unknown>) =>
        h.app.inject({ method: 'POST', url: `/api/v1/quote-requests/${id}/reject-revision`, cookies: CUSTOMER, payload });
      const state = async (id: string) =>
        (
          (await sql(
            `select "status", "version", "decline_reason_id" as "declineReasonId",
                    (select count(*)::int from "quote_request_events" e where e."quote_request_id" = q."id") as "events"
               from "quote_requests" q where q."id" = ?`,
            [id],
          )) as Array<Record<string, unknown>>
        )[0];

      it('refuses a decline without a reason with RFQ_DECLINE_REASON_REQUIRED and writes nothing; the same decline with one succeeds', async () => {
        const quote = await raise();
        const before = await state(quote.id);

        const refused = await reject(quote.id, { expectedRevisionNumber: quote.currentRevisionNumber, reason: 'No longer needed' });
        expect(refused.statusCode, refused.body).toBe(422);
        expect((refused.json() as { error: { code: string } }).error.code).toBe('RFQ_DECLINE_REASON_REQUIRED');
        expect(await state(quote.id)).toEqual(before);

        const accepted = await reject(quote.id, {
          expectedRevisionNumber: quote.currentRevisionNumber,
          reason: 'No longer needed',
          reasonCode: 'delivery_time',
        });
        expect(accepted.statusCode, accepted.body).toBe(200);
        expect(await state(quote.id)).toMatchObject({ status: 'Canceled', declineReasonId: '00000000-0000-4000-8000-000000022503' });
      });

      it('answers not found and the quote’s own refusals before asking for a reason', async () => {
        const unknown = await reject('00000000-0000-4000-8000-0000000225ff', { expectedRevisionNumber: 1 });
        expect(unknown.statusCode, unknown.body).toBe(404);

        const closed = await raise();
        expect((await reject(closed.id, { expectedRevisionNumber: closed.currentRevisionNumber, reasonCode: 'price_too_high' })).statusCode).toBe(200);
        const again = await reject(closed.id, { expectedRevisionNumber: closed.currentRevisionNumber });
        expect(again.statusCode, again.body).toBe(409);
        expect((again.json() as { error: { code: string } }).error.code).toBe('RFQ_NOT_QUOTED');

        const open = await raise();
        const stale = await reject(open.id, { expectedRevisionNumber: open.currentRevisionNumber + 5 });
        expect(stale.statusCode, stale.body).toBe(409);
        expect((stale.json() as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');
      });

      it('asks for none once every reason is archived', async () => {
        const quote = await raise();
        const active = (await sql(`select "id" from "quote_decline_reasons" where "archived_at" is null`)) as Array<{ id: string }>;
        expect(active.length).toBeGreaterThan(0);
        await sql(`update "quote_decline_reasons" set "archived_at" = now() where "archived_at" is null`);
        try {
          const res = await reject(quote.id, { expectedRevisionNumber: quote.currentRevisionNumber });
          expect(res.statusCode, res.body).toBe(200);
          expect(await state(quote.id)).toMatchObject({ status: 'Canceled', declineReasonId: null });
        } finally {
          const ids = active.map((row) => row.id);
          await sql(`update "quote_decline_reasons" set "archived_at" = null where "id" in (${ids.map(() => '?').join(', ')})`, ids);
        }
      });
    });
  });

  /**
   * `specs/225-quote-decline-reasons/` T022 (customer-api.md §3, §5; FR-030, FR-064, FR-065) — the
   * change request route: a session first, one 404 for what the caller may not see before any 409,
   * and the shape a customer reads.
   */
  describe('specs/225-quote-decline-reasons — change requests', () => {
    const CUSTOMER = { b2b_session: 'stub-customer-session' };
    const ADMIN = { b2b_session: 'stub-admin-session' };
    const UNKNOWN = '00000000-0000-4000-8000-0000002252ff';
    const normalised = (body: string, id: string) => body.replace(/"(requestId|traceId)":"[^"]*"/g, '"$1":"-"').split(id).join('<id>');
    const operatorQuote = async (organizationId?: string, customerAccountId?: string, shared = true) => {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/admin/quote-requests',
        cookies: ADMIN,
        payload: {
          ...(organizationId ? { organizationId, customerAccountId } : { organizationId: TEST_ORGANIZATION_ID, customerAccountId: TEST_CUSTOMER_ID }),
          items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1, agreedUnitPrice: 10 }],
        },
      });
      expect(res.statusCode, res.body).toBe(201);
      const { id } = (res.json() as { data: { id: string } }).data;
      if (shared) await shareQuoteRequestForTest(h.app, id);
      return id;
    };
    const ask = (id: string, cookies: Record<string, string> | undefined, comment = 'Two deliveries') =>
      h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${id}/request-change`,
        ...(cookies ? { cookies } : {}),
        payload: { expectedRevisionNumber: 1, comment },
      });

    beforeAll(async () => {
      await seedOtherTestCustomer(h.em().fork());
    });

    it('needs a session: 401 without one, and nothing is written', async () => {
      const id = await operatorQuote();
      const res = await ask(id, undefined);
      expect(res.statusCode, res.body).toBe(401);
      const detail = await h.app.inject({ method: 'GET', url: `/api/v1/quote-requests/${id}`, cookies: CUSTOMER });
      expect((detail.json() as { data: { beingChanged: boolean } }).data.beingChanged).toBe(false);
    });

    it("another Organization's, an unshared and an unknown id answer 404 with one body, before the 409 a visible quote gets", async () => {
      const visible = await operatorQuote();
      expect((await ask(visible, CUSTOMER)).statusCode).toBe(200);
      const foreign = await operatorQuote(OTHER_TEST_ORGANIZATION_ID, OTHER_TEST_CUSTOMER_ID);
      const unshared = await operatorQuote(undefined, undefined, false);
      const replies = await Promise.all([foreign, unshared, UNKNOWN].map(async (id) => ({ id, res: await ask(id, CUSTOMER) })));
      for (const { res } of replies) expect(res.statusCode, res.body).toBe(404);
      expect(new Set(replies.map(({ id, res }) => normalised(res.body, id))).size).toBe(1);
      const again = await ask(visible, CUSTOMER);
      expect(again.statusCode).toBe(409);
      expect((again.json() as { error: { code: string } }).error.code).toBe('RFQ_CHANGE_ALREADY_REQUESTED');
    });

    it("answers the quote being changed with the customer's comment and moment, no author; the history entry carries the comment", async () => {
      const id = await operatorQuote();
      const res = await ask(id, CUSTOMER, '  Split the delivery  ');
      expect(res.statusCode, res.body).toBe(200);
      const data = (res.json() as { data: Record<string, unknown> & { events: Array<{ eventType: string; payload: Record<string, unknown> }> } }).data;
      expect(data).toMatchObject({
        status: 'Created from admin',
        awaitingCustomerRevisionAcceptance: false,
        beingChanged: true,
        changeRequest: { comment: 'Split the delivery', requestedAt: expect.any(String) },
      });
      expect(data['changeRequest']).not.toHaveProperty('requestedBy');
      expect(data.events.find((event) => event.eventType === 'change-requested')?.payload).toEqual({
        type: 'change-requested',
        note: 'Split the delivery',
        revisionNumber: 1,
      });
      expect(quoteRequestSchema.safeParse(data).success).toBe(true);
      const list = await h.app.inject({ method: 'GET', url: '/api/v1/quote-requests', cookies: CUSTOMER });
      expect((list.json() as { data: Array<{ id: string; beingChanged?: boolean }> }).data.find((row) => row.id === id)).toMatchObject({ beingChanged: true });
    });
  });
});
