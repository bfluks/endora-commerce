import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES, SALES_CHANNEL_AUDIT_ACTIONS } from '@endora-commerce/contracts';
import { setupTestDb, type TestDb } from '../../helpers/test-db.js';
import { EventBus } from '@endora-commerce/platform/events';
import { AuditLogService, DefaultChannelReconciler } from '@endora-commerce/platform/composition';
import { AuditLogEntry, SalesChannel } from '@endora-commerce/platform/kernel';
import { HttpError } from '@endora-commerce/platform/http';
import { SalesChannelMembershipService } from '../../../src/kernel/sales-channels/sales-channel-membership.service.js';
import { Product } from '../../helpers/package-entities.js';

/**
 * Spec 193 R-11 [real DB] — the kernel's set-based membership writes (`addManyToChannel`,
 * `removeManyFromChannel`) against Postgres, where the floor's grouped count, the rebind and the
 * audit rows run as real statements: one audit row and one event per changed product, the
 * at-least-one-channel floor (FR-008) refused before anything is deleted, and the fallback
 * re-binding exactly the products it would orphan. The governed and token paths are the
 * website rule's ([PG] `product_visibility_rules/website-rule*.test.ts`).
 */
describe('membership batch writes against Postgres (spec 193 R-11)', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await db.beginTx();
  });

  async function fixture(label: string): Promise<{ def: SalesChannel; a: SalesChannel; b: SalesChannel; products: string[] }> {
    const em = db.em();
    await new DefaultChannelReconciler(() => em).run();
    const def = await em.findOneOrFail(SalesChannel, { systemDefault: true });
    const channel = (code: string) =>
      em.create(SalesChannel, {
        code,
        name: { en: code },
        defaultLanguage: 'en',
        defaultCurrency: 'EUR',
        languages: ['en'],
        currencies: ['EUR'],
        active: true,
        systemDefault: false,
        version: 1,
      });
    const a = channel(`mb-${label}-a`);
    const b = channel(`mb-${label}-b`);
    const products = [1, 2, 3, 4].map((n) =>
      em.create(Product, {
        sku: `MB-${label}-${n}`,
        slug: `mb-${label}-${n}`,
        type: 'simple',
        status: 'active',
        name: `MB ${label} ${n}`,
        description: 'fixture',
        visibility: 'public',
        attributeValues: {},
        allowedOrganizationIds: [],
      }),
    );
    await em.persist([a, b, ...products]).flush();
    return { def, a, b, products: products.map((p) => p.id) };
  }

  function service(): { svc: SalesChannelMembershipService; events: string[] } {
    const eventBus = new EventBus();
    const events: string[] = [];
    eventBus.on('sales_channels.membership_changed', (payload) => {
      const p = payload as unknown as { channelId: string; entityId: string; op: string };
      events.push(`${p.op}:${p.channelId}:${p.entityId}`);
    });
    return { svc: new SalesChannelMembershipService(() => db.em(), eventBus, new AuditLogService(() => db.em())), events };
  }

  const channelsOf = async (svc: SalesChannelMembershipService, id: string) =>
    (await svc.listChannelsForEntity('product', id)).map((c) => c.id).sort();

  const auditOps = async (channelId: string, ids: readonly string[]) => {
    const rows = await db.em().find(AuditLogEntry, {
      action: SALES_CHANNEL_AUDIT_ACTIONS.MEMBERSHIP_CHANGED,
      objectId: { $in: ids.map((id) => `${channelId}:product:${id}`) },
    });
    return rows.map((r) => r.stateAfter as { entityId: string; op: string; fallbackAppliedToDefault?: boolean }).sort((x, y) => x.entityId.localeCompare(y.entityId));
  };

  it('addManyToChannel inserts the missing pairs, one audit row and one event each', async () => {
    try {
      const { a, products } = await fixture('add');
      const { svc, events } = service();
      await svc.addToChannel(a.id, 'product', products[0]!);
      events.length = 0;
      const result = await svc.addManyToChannel(a.id, 'product', [...products, products[1]!]);
      expect(result).toEqual({ changedIds: products.slice(1) });
      for (const id of products) expect(await channelsOf(svc, id)).toContain(a.id);
      const ops = await auditOps(a.id, products.slice(1));
      expect(ops.map((o) => o.op)).toEqual(['add', 'add', 'add']);
      expect(events).toEqual(products.slice(1).map((id) => `add:${a.id}:${id}`));
    } finally {
      await db.rollbackTx();
    }
  });

  it('removeManyFromChannel refuses a batch that would orphan a product and writes nothing', async () => {
    try {
      const { a, b, products } = await fixture('refuse');
      const { svc, events } = service();
      const [kept, orphan] = products;
      await svc.addManyToChannel(a.id, 'product', [kept!, orphan!]);
      await svc.addToChannel(b.id, 'product', kept!);
      events.length = 0;
      const error = await svc.removeManyFromChannel(a.id, 'product', [kept!, orphan!]).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).code).toBe(ERROR_CODES.ENTITY_WOULD_HAVE_ZERO_CHANNELS);
      expect(await channelsOf(svc, kept!)).toEqual([a.id, b.id].sort());
      expect(await channelsOf(svc, orphan!)).toEqual([a.id]);
      expect((await auditOps(a.id, [kept!, orphan!])).filter((o) => o.op === 'remove')).toEqual([]);
      expect(events).toEqual([]);
    } finally {
      await db.rollbackTx();
    }
  });

  it('removeManyFromChannel with fallbackToDefault re-binds exactly the orphans, one audit row each', async () => {
    try {
      const { def, a, b, products } = await fixture('fallback');
      const { svc, events } = service();
      const [kept, orphan, stranger] = products;
      await svc.addManyToChannel(a.id, 'product', [kept!, orphan!]);
      await svc.addToChannel(b.id, 'product', kept!);
      events.length = 0;
      const result = await svc.removeManyFromChannel(a.id, 'product', [kept!, orphan!, stranger!], { fallbackToDefault: true });
      expect(result).toEqual({ changedIds: [kept!, orphan!], fallbackAppliedToDefaultIds: [orphan!] });
      expect(await channelsOf(svc, kept!)).toEqual([b.id]);
      expect(await channelsOf(svc, orphan!)).toEqual([def.id]);
      expect(await channelsOf(svc, stranger!)).toEqual([]);
      const removes = (await auditOps(a.id, [kept!, orphan!])).filter((o) => o.op === 'remove');
      expect(removes).toHaveLength(2);
      expect(removes.find((o) => o.entityId === orphan)?.fallbackAppliedToDefault).toBe(true);
      expect(removes.find((o) => o.entityId === kept)?.fallbackAppliedToDefault).toBeUndefined();
      expect(events).toEqual([`remove:${a.id}:${kept}`, `remove:${a.id}:${orphan}`]);
    } finally {
      await db.rollbackTx();
    }
  });
});
