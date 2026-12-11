import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpError } from '@endora-commerce/platform/http';
import type { RequireAdminFactory } from '@endora-commerce/platform/kernel';
import { registerProductFeedsAdminRoutes, type ProductFeedsAdminRoutesDeps } from './routes.admin.js';
import { registerProductFeedsDeliveryRoutes, type ProductFeedsDeliveryRoutesDeps } from './routes.delivery.js';
import { createProductFeedRefusal } from './product-visibility-refusal.js';

/**
 * `specs/202-product-visibility-rules/` T142 (FR-087, P2, TM-22) — where the refusal sits, without a
 * database: the admin and delivery routes registered over dependencies that record every use and
 * throw. A restricted administrator gets the refusal on exactly six routes (and the `HEAD` of both
 * downloads) with no dependency touched, after `requireAdmin` and before anything else; every other
 * route reaches its handler as before. The database-backed proof is
 * `backend/test/contract/product_feeds/restricted-refusals.contract.test.ts` and
 * `backend/test/integration/product_feeds/product-visibility-refusals.test.ts`.
 */

const FEED = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';
const BASE = '/api/v1/admin/product-feeds';

const REFUSED: Array<{ method: 'GET' | 'HEAD' | 'POST' | 'PUT'; url: string; code: string; payload?: unknown }> = [
  { method: 'POST', url: BASE, code: 'product_visibility_restricted_product_feed_create', payload: { name: 42 } },
  { method: 'POST', url: `${BASE}/${FEED}/duplicate`, code: 'product_visibility_restricted_product_feed_duplicate', payload: {} },
  { method: 'POST', url: `${BASE}/not-a-uuid/token/rotate`, code: 'product_visibility_restricted_product_feed_token_rotate' },
  { method: 'GET', url: `${BASE}/${FEED}/runs/${RUN}/artefact`, code: 'product_visibility_restricted_product_feed_download' },
  { method: 'HEAD', url: `${BASE}/${FEED}/runs/${RUN}/artefact`, code: 'product_visibility_restricted_product_feed_download' },
  { method: 'GET', url: `${BASE}/${FEED}/artefact`, code: 'product_visibility_restricted_product_feed_download' },
  { method: 'HEAD', url: `${BASE}/${FEED}/artefact`, code: 'product_visibility_restricted_product_feed_download' },
  { method: 'PUT', url: `${BASE}/${FEED}/delivery`, code: 'product_visibility_restricted_product_feed_delivery_update', payload: { protocol: 'gopher' } },
];

const UNGUARDED: Array<{ method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; url: string; payload?: unknown }> = [
  { method: 'GET', url: BASE },
  { method: 'GET', url: `${BASE}/${FEED}` },
  { method: 'PATCH', url: `${BASE}/${FEED}`, payload: { name: 'Renamed' } },
  { method: 'DELETE', url: `${BASE}/${FEED}` },
  { method: 'POST', url: `${BASE}/${FEED}/generate` },
  { method: 'POST', url: `${BASE}/${FEED}/token/revoke` },
  { method: 'GET', url: `${BASE}/${FEED}/runs` },
  { method: 'GET', url: `${BASE}/${FEED}/runs/${RUN}` },
  { method: 'GET', url: `${BASE}/${FEED}/delivery` },
  { method: 'DELETE', url: `${BASE}/${FEED}/delivery` },
  { method: 'GET', url: `${BASE}/${FEED}/delivery/attempts` },
  { method: 'POST', url: `${BASE}/${FEED}/delivery/test`, payload: {} },
];

let app: FastifyInstance | null = null;

afterEach(async () => {
  await app?.close();
  app = null;
});

/** A dependency whose every member records its use and throws. */
function tripwire<T>(name: string, used: string[]): T {
  return new Proxy(
    {},
    {
      get: (_target, member) => {
        if (member === 'then') return undefined;
        return () => {
          used.push(`${name}.${String(member)}`);
          throw new Error(`${name}.${String(member)} reached`);
        };
      },
    },
  ) as T;
}

async function appFor(restricted: boolean) {
  const order: string[] = [];
  const used: string[] = [];
  const requireAdmin = ((permission?: string) => async () => {
    order.push(`requireAdmin:${permission}`);
  }) as unknown as RequireAdminFactory;
  const refuseRestricted = createProductFeedRefusal({
    restriction: {
      isRestricted: async () => {
        order.push('isRestricted');
        return restricted;
      },
    },
    resolveAdminUserId: (request: FastifyRequest) => {
      void request;
      return '33333333-3333-4333-8333-333333333333';
    },
    log: { warn: () => undefined },
  });
  const instance = Fastify();
  // The platform envelope's shape, for what these assertions read.
  instance.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send({ error: { code: error.code, details: error.details ?? null } });
    }
    return reply.status(500).send({ error: { code: 'INTERNAL', details: null } });
  });
  await registerProductFeedsAdminRoutes(instance, {
    requireAdmin,
    refuseRestricted,
    emFactory: tripwire<ProductFeedsAdminRoutesDeps['emFactory']>('emFactory', used),
    feeds: tripwire<ProductFeedsAdminRoutesDeps['feeds']>('feeds', used),
    selection: tripwire<ProductFeedsAdminRoutesDeps['selection']>('selection', used),
    artefactStore: tripwire<ProductFeedsAdminRoutesDeps['artefactStore']>('artefactStore', used),
    tokenCache: tripwire<ProductFeedsAdminRoutesDeps['tokenCache']>('tokenCache', used),
    enqueueRun: async () => {
      used.push('enqueueRun');
    },
  });
  await registerProductFeedsDeliveryRoutes(instance, {
    requireAdmin,
    refuseRestricted,
    config: tripwire<ProductFeedsDeliveryRoutesDeps['config']>('config', used),
    delivery: tripwire<ProductFeedsDeliveryRoutesDeps['delivery']>('delivery', used),
  });
  app = instance;
  return { app: instance, order, used };
}

describe('product feed routes — where the restricted-visibility refusal sits (spec 202 FR-087)', () => {
  it('refuses the six routes and both HEADs, after the write permission and before any dependency', async () => {
    const { app: server, order, used } = await appFor(true);
    for (const route of REFUSED) {
      order.length = 0;
      const res = await server.inject({ method: route.method, url: route.url, ...(route.payload ? { payload: route.payload } : {}) });
      const label = `${route.method} ${route.url}`;
      expect(res.statusCode, label).toBe(403);
      if (route.method !== 'HEAD') {
        expect(res.json().error, label).toEqual({
          code: 'FORBIDDEN',
          details: { reason: 'product_visibility_restricted', code: route.code },
        });
      }
      expect(order, label).toEqual(['requireAdmin:product_feeds:write', 'isRestricted']);
    }
    expect(used).toEqual([]);
  });

  it('leaves every other route to its handler, and never asks the restriction', async () => {
    const { app: server, order } = await appFor(true);
    for (const route of UNGUARDED) {
      order.length = 0;
      const res = await server.inject({ method: route.method, url: route.url, ...(route.payload ? { payload: route.payload } : {}) });
      const label = `${route.method} ${route.url}`;
      expect(res.body, label).not.toContain('product_visibility_restricted');
      expect(order, label).not.toContain('isRestricted');
    }
  });

  it('an unrestricted administrator reaches the handlers of the six routes', async () => {
    const { app: server, used } = await appFor(false);
    for (const route of REFUSED.filter((r) => r.method !== 'HEAD')) {
      const res = await server.inject({ method: route.method, url: route.url, ...(route.payload ? { payload: route.payload } : {}) });
      expect(res.body, `${route.method} ${route.url}`).not.toContain('product_visibility_restricted');
    }
    // The handlers ran: the ones with a valid id and no body reached their dependencies.
    expect(used.length).toBeGreaterThan(0);
  });
});
