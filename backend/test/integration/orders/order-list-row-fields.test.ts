import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrderCommandPort, OrderListPort } from '@endora-commerce/contracts';
import { enterSystemScope } from '@endora-commerce/platform/kernel';
import {
  setupBackendServer,
  teardownBackendServer,
  type BackendServerHandle,
} from '../../helpers/test-server.js';
import { CRM_ADMIN, CRM_CUSTOMER, seedCrmOrder } from '../../helpers/seed-crm.js';
import { TEST_CUSTOMER_ID } from '../../helpers/test-actors.js';
import { withSystemScope } from '../../../src/tenancy/escape-hatch.js';

/**
 * `specs/227-list-layouts/` FR-051, FR-056, FR-061 — the fields the admin order
 * list gains are answered by `GET /api/v1/admin/orders` only.
 *
 * `OrderListService.list` also serves the buyer's own order history, the
 * customer panel of the admin customer screen and `orderListPort`. Each of them
 * answers, for **one order that has every new value**, exactly the keys a row
 * carried before the feature; the admin list, over the same order, is the
 * control that the value is really there to leak.
 *
 * Each later slice adds its value to the order below and its field to
 * `ADMIN_ONLY` (tasks T214, T311, T5xx, T7xx).
 */
const ROW_KEYS = [
  'billToName',
  'businessId',
  'createdAt',
  'currency',
  'customerName',
  'deliveryMethodName',
  'id',
  'organizationId',
  'organizationName',
  'paymentMethodName',
  'paymentStatus',
  'placedAt',
  'salesChannelId',
  'salesChannelName',
  'shipToName',
  'status',
  'statusName',
  'total',
];
const ADMIN_ONLY = ['externalReferences'];

interface Rows {
  data: Array<Record<string, unknown> & { id: string }>;
}

describe('order list rows — the admin-only fields reach no other reader (spec 227)', () => {
  let h: BackendServerHandle;
  let orderId: string;
  const reference = `RF-${randomUUID().slice(0, 8)}`;

  const rowOf = (rows: Array<Record<string, unknown> & { id: string }>): Record<string, unknown> => {
    const row = rows.find((r) => r.id === orderId);
    expect(row, 'the order is on the page').toBeDefined();
    return row!;
  };

  beforeAll(async () => {
    h = await setupBackendServer();
    orderId = (await seedCrmOrder(h.em())).id;
    const port = h.container.resolve<OrderCommandPort>('orderCommandPort');
    await enterSystemScope('test: an external system gives the order its number', () =>
      port.setExternalReference(orderId, 'erp_connector', { state: 'synced', reference }),
    );
  });

  afterAll(async () => {
    await teardownBackendServer(h);
  });

  it('the admin list, the control, answers the new fields with their values', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/admin/orders?q=${encodeURIComponent(reference)}`,
      cookies: CRM_ADMIN,
    });
    expect(res.statusCode, res.body).toBe(200);
    const row = rowOf((res.json() as Rows).data);
    expect(Object.keys(row).sort()).toEqual([...ROW_KEYS, ...ADMIN_ONLY].sort());
    expect(row['externalReferences']).toEqual([{ system: 'erp_connector', reference }]);
  });

  it("the buyer's own order history answers today's keys", async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/v1/me/customer/orders?pageSize=100',
      cookies: CRM_CUSTOMER,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(Object.keys(rowOf((res.json() as Rows).data)).sort()).toEqual(ROW_KEYS);
  });

  it("the customer panel of the admin customer screen answers today's keys", async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/admin/customers/${TEST_CUSTOMER_ID}/orders?pageSize=100`,
      cookies: CRM_ADMIN,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(Object.keys(rowOf((res.json() as Rows).data)).sort()).toEqual(ROW_KEYS);
  });

  it("orderListPort answers today's keys", async () => {
    const port = h.container.resolve<OrderListPort>('orderListPort');
    const result = await withSystemScope('test: a caller of the port', () =>
      port.list({ q: reference, page: 1, pageSize: 10 }),
    );
    const rows = result.rows as unknown as Array<Record<string, unknown> & { id: string }>;
    expect(Object.keys(rowOf(rows)).sort()).toEqual(ROW_KEYS);
  });
});
