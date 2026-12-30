import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrderCommandPort } from '@endora-commerce/contracts';
import { enterSystemScope } from '@endora-commerce/platform/kernel';
import {
  setupBackendServer,
  teardownBackendServer,
  type BackendServerHandle,
} from '../../helpers/test-server.js';
import { CRM_ADMIN, seedCrmOrder } from '../../helpers/seed-crm.js';

/**
 * Issue #1030 — the admin orders list finds an order by the number an
 * external system gave it. An operator with the ERP's number on the phone
 * types it into the list's search, and the order the connector recorded that
 * number on comes back, whatever system recorded it.
 *
 * Every reference carries this file's own run tag, because the suite shares
 * one database and the list is unscoped for a platform admin.
 */
const RUN = randomUUID().slice(0, 8).toUpperCase();
/** A tag of its own for the two-system order, so a search for `RUN` keeps answering what it answers. */
const TWO = `T${randomUUID().slice(0, 8).toUpperCase()}`;

interface ListBody {
  data: Array<{ id: string; externalReferences?: Array<{ system: string; reference: string }> }>;
  pagination: { total: number };
}

describe('admin orders list — search by external reference (issue #1030)', () => {
  let h: BackendServerHandle;
  let erpOrderId: string;
  let wmsOrderId: string;
  let plainOrderId: string;
  let twoSystemsOrderId: string;

  const search = async (q: string): Promise<string[]> => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/admin/orders?q=${encodeURIComponent(q)}&pageSize=100`,
      cookies: CRM_ADMIN,
    });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as ListBody).data.map((row) => row.id).sort();
  };

  beforeAll(async () => {
    h = await setupBackendServer();
    const em = h.em();
    erpOrderId = (await seedCrmOrder(em)).id;
    wmsOrderId = (await seedCrmOrder(em)).id;
    plainOrderId = (await seedCrmOrder(em)).id;
    twoSystemsOrderId = (await seedCrmOrder(em)).id;
    const port = h.container.resolve<OrderCommandPort>('orderCommandPort');
    await enterSystemScope('test: connectors record their references', async () => {
      await port.setExternalReference(erpOrderId, 'erp_connector', { state: 'synced', reference: `ZS/${RUN}/1042` });
      await port.setExternalReference(wmsOrderId, 'wms_connector', { state: 'synced', reference: `WMS-${RUN}-7` });
      await port.setExternalReference(plainOrderId, 'erp_connector', { state: 'error', message: `Order ZS/${RUN}/1042 refused` });
      // Recorded out of order, and a third system that has not answered with a number yet.
      await port.setExternalReference(twoSystemsOrderId, 'wms_connector', { state: 'synced', reference: `${TWO}-W` });
      await port.setExternalReference(twoSystemsOrderId, 'carrier_connector', { state: 'pending' });
      await port.setExternalReference(twoSystemsOrderId, 'erp_connector', { state: 'synced', reference: `${TWO}-E` });
    });
  });

  afterAll(async () => {
    await teardownBackendServer(h);
  });

  it('finds the order by its full external reference', async () => {
    expect(await search(`ZS/${RUN}/1042`)).toEqual([erpOrderId]);
  });

  it('finds it by a fragment, case-insensitively, as the order number search does', async () => {
    expect(await search(`zs/${RUN.toLowerCase()}`)).toEqual([erpOrderId]);
  });

  it('matches a reference whichever system recorded it', async () => {
    expect(await search(`WMS-${RUN}`)).toEqual([wmsOrderId]);
    expect(await search(RUN)).toEqual([erpOrderId, wmsOrderId].sort());
  });

  it('does not match an external system’s message', async () => {
    expect(await search(`ZS/${RUN}/1042 refused`)).toEqual([]);
  });

  // Spec 227 FR-045 — the column shows each system's number; FR-046 — the CSV keeps its columns.
  it('puts the number each system gave on the admin row, ordered by system, and no entry for a system without one', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/admin/orders?q=${encodeURIComponent(TWO)}`,
      cookies: CRM_ADMIN,
    });
    expect(res.statusCode, res.body).toBe(200);
    const rows = (res.json() as ListBody).data;
    expect(rows.map((row) => row.id)).toEqual([twoSystemsOrderId]);
    expect(rows[0]!.externalReferences).toEqual([
      { system: 'erp_connector', reference: `${TWO}-E` },
      { system: 'wms_connector', reference: `${TWO}-W` },
    ]);
    const plain = await h.app.inject({
      method: 'GET',
      url: `/api/v1/admin/orders?q=${encodeURIComponent(`ZS/${RUN}/1042`)}`,
      cookies: CRM_ADMIN,
    });
    expect((plain.json() as ListBody).data[0]!.externalReferences).toEqual([
      { system: 'erp_connector', reference: `ZS/${RUN}/1042` },
    ]);
  });

  it('leaves the CSV export with the columns it has, without the references', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/admin/orders/export?q=${encodeURIComponent(TWO)}`,
      cookies: CRM_ADMIN,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['x-export-row-count']).toBe('1');
    const [header, row, ...rest] = res.body.replace(/^\uFEFF/, '').split('\r\n');
    expect(header!.split(',')).toEqual([
      'businessId', 'customer', 'organization', 'status', 'paymentStatus', 'total', 'currency', 'placedAt',
    ]);
    expect(row!.split(',')).toHaveLength(8);
    expect(row).not.toContain(TWO);
    expect(rest).toEqual([]);
  });
});
