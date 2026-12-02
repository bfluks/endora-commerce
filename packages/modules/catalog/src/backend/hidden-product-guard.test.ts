import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { EntityManager } from '@mikro-orm/postgresql';
import { BY_ID_ROUTES, createCatalogRequestVisibility, installHiddenProductGuard } from './hidden-product-guard.js';

/**
 * Spec 193 FR-088 — the guard is default-closed: every catalog admin route that names a product
 * by id declares how the guard answers it (`'in-handler'`, or the deleted rows its handler reads),
 * and a route without a declaration refuses to mount. Asked without visibility wiring too: the
 * declaration is code, not configuration.
 */
function appWith(route: { method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; url: string }) {
  const app = Fastify();
  const emFactory = () => ({}) as EntityManager;
  installHiddenProductGuard(app, {
    visibility: undefined,
    requestVisibility: createCatalogRequestVisibility({ visibility: undefined, resolveAdminUserId: undefined, emFactory }),
    emFactory,
  });
  app.route({ ...route, handler: async () => ({}) });
  return app;
}

describe('hidden-product guard — every by-id route is declared (spec 193, FR-088)', () => {
  it('a by-id catalog route with no declaration refuses to mount', () => {
    expect(() => appWith({ method: 'POST', url: '/api/v1/admin/catalog/products/:id/not-declared' })).toThrow(
      /POST \/api\/v1\/admin\/catalog\/products\/:id\/not-declared .* not on BY_ID_ROUTES/,
    );
  });

  it('a declared by-id route mounts, and a route that names no product is not asked', async () => {
    for (const url of ['/api/v1/admin/catalog/products/:id', '/api/v1/admin/catalog/attributes/:idOrKey']) {
      const app = appWith({ method: 'GET', url });
      await expect(app.ready()).resolves.toBeDefined();
      await app.close();
    }
  });

  it('a route the guard answers declares the deleted rows its handler reads', () => {
    const undeclared = Object.entries(BY_ID_ROUTES)
      .filter(([, rule]) => rule !== 'in-handler' && rule.deleted !== 'live' && rule.deleted !== 'any')
      .map(([key]) => key);
    expect(undeclared).toEqual([]);
  });
});
