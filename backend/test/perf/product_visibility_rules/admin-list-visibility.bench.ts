// perf-weight: heavy — a 50 000-product catalogue with 150 000 variants in three currencies; minutes of fixture and builds.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminProductVisibilityScope, PriceBookWritePort } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { ensureBaseBookSql } from '../../helpers/price-book-sql.js';
import { withSystemScope } from '../../../src/tenancy/escape-hatch.js';
import {
  ADMIN,
  call,
  clearConfiguration,
  clearFlags,
  flagsOf,
  forgetTestRoles,
  roleWith,
  scopePort,
  settleFlags,
  waitForMark,
} from '../../integration/product_visibility_rules/fixtures.js';
import { clearWebsiteRules, createChannel, websiteRules } from '../../integration/product_visibility_rules/website-rule-fixtures.js';

/**
 * Spec 193 T035 (research R-5, R-16; SC-007, SC-008) — the catalogue-price flags at scale.
 *
 * Measures, on `PERF_PRODUCTS` products (default 50 000) of which every third is configurable
 * with `PERF_VARIANTS_PER` variants (default 9: 150 000 variants), base-priced in PLN, EUR and
 * USD (the variants inherit), with one product in seven unpriced and one in five at zero:
 *
 *  * a whole rebuild per currency (budget ≤ 150 s, FR-062 / SC-008);
 *  * a targeted price change, from the write to the flags reflecting it (budget ≤ 60 s);
 *  * the predicate in isolation: count and first page of `products` unrestricted vs restricted,
 *    p95 (budget: restricted ≤ unrestricted + 50 ms and ≤ 300 ms, R-16);
 *  * the same budget over HTTP on the catalog admin list (T098): first page, deep page, counts,
 *    search, select-all and global search, the platform administrator against a role mapped to a
 *    category — each asserted to answer a non-empty result (smaller than the administrator's, but
 *    for global search's capped hit list) before it is timed;
 *  * a website-rule attach on an empty channel: products evaluated per second (preview) and
 *    admitted per second (apply), recorded;
 *  * SC-008's other half: while a currency rebuilds after a designation change, no product that
 *    qualifies only through that currency is visible (the scope drops it).
 *
 * Recorded, not run in CI (`PERF_RUN=true`). Numbers go to research.md R-5 / R-16.
 */
const shouldRun = process.env['PERF_RUN'] === 'true';
const productCount = Number(process.env['PERF_PRODUCTS'] ?? '50000');
const variantsPer = Number(process.env['PERF_VARIANTS_PER'] ?? '9');
const iterations = Number(process.env['PERF_ITERATIONS'] ?? '100');
const CURRENCIES = ['PLN', 'EUR', 'USD'] as const;

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
}

describe.skipIf(!shouldRun)('product visibility — flags and predicate at scale (spec 193, T035)', () => {
  let h: BackendServerHandle;
  let productIds: string[];
  const sql = <T>(s: string, p: unknown[] = []) => h.em().getConnection().execute<T[]>(s, p);
  const results: Record<string, number> = {};

  beforeAll(async () => {
    h = await setupBackendServer();
    await clearConfiguration(h);
    await clearFlags(h);
    const stamp = Date.now();
    await sql(
      `insert into "currencies" ("code", "label", "symbol", "is_default", "is_active", "sort_order", "created_at", "updated_at")
       values ('USD', 'US dollar', '$', false, true, 9, now(), now()) on conflict ("code") do update set "is_active" = true`,
    );
    await sql(
      `insert into "products" ("id", "sku", "slug", "type", "status", "name", "description", "visibility", "attribute_values", "created_at", "updated_at")
       select gen_random_uuid(), 'PVR-' || ? || '-' || g, 'pvr-' || ? || '-' || g,
              case when g % 3 = 0 then 'configurable' else 'simple' end, 'active', 'x', 'x', 'public', '{}'::jsonb, now(), now()
         from generate_series(1, ?) g`,
      [stamp, stamp, productCount],
    );
    productIds = (await sql<{ id: string }>(`select "id" from "products" where "sku" like ? order by "sku"`, [`PVR-${stamp}-%`])).map((r) => r.id);
    await sql(
      `insert into "product_variants" ("id", "parent_product_id", "sku", "variant_attribute_values", "created_at", "updated_at")
       select gen_random_uuid(), p."id", p."sku" || '-v' || v, '{}'::jsonb, now(), now()
         from "products" p cross join generate_series(1, ?) v
        where p."sku" like ? and p."type" = 'configurable'`,
      [variantsPer, `PVR-${stamp}-%`],
    );
    for (const [i, code] of CURRENCIES.entries()) {
      const base = await ensureBaseBookSql(h.em(), code);
      // Every product priced except one in seven; one in five at zero.
      await sql(
        `insert into "price_list_matrix_entries" ("id", "price_list_id", "product_id", "min_quantity", "price_type", "amount", "created_at", "updated_at")
         select gen_random_uuid(), ?, p, 1, 'fixed',
                case when n % 5 = ? then 0 else (10 + random() * 990)::numeric(14,4) end, now(), now()
           from unnest(?::uuid[]) with ordinality as t(p, n) where n % 7 <> ?`,
        [base, i, `{${productIds.join(',')}}`, i],
      );
    }
    // A catalogue of this size has planner statistics in production. Without this, the first
    // restricted list request after the fixture took 32 – 36 s in two runs (T098); with it, none
    // passed 0.25 s.
    await sql(`analyze "products", "product_variants", "price_list_matrix_entries"`);
  }, 60 * 60_000);

  afterAll(async () => {
    // eslint-disable-next-line no-console -- a benchmark reports what it measured.
    console.log('[pvr-bench]', JSON.stringify({ productCount, variantsPer, ...results }));
    await clearConfiguration(h);
    await clearFlags(h);
    forgetTestRoles();
    await teardownBackendServer(h);
  });

  it('builds each currency inside the rebuild bound (≤ 150 s)', async () => {
    await flagsOf(h).requestRebuild([...CURRENCIES]);
    for (const code of CURRENCIES) {
      const started = Date.now();
      expect(await flagsOf(h).rebuildCurrency(code)).toBe(true);
      results[`rebuild_${code}_ms`] = Date.now() - started;
      expect(results[`rebuild_${code}_ms`]).toBeLessThan(150_000);
    }
  }, 30 * 60_000);

  it('reflects a targeted price change inside the targeted bound (≤ 60 s)', async () => {
    const target = productIds[1]!;
    const write = (h.container as unknown as { resolve<T>(n: string): T }).resolve<PriceBookWritePort>('priceBookWritePort');
    const started = Date.now();
    await withSystemScope('pvr bench: targeted price change', () =>
      write.replaceBasePrices(target, { byCurrency: { PLN: { product: [{ minQuantity: 1, maxQuantity: null, amount: '0' }], variants: {} } } }),
    );
    await waitForMark(h, target);
    await settleFlags(h);
    results['targeted_ms'] = Date.now() - started;
    const [row] = await sql<{ has_positive: boolean }>(
      `select p."has_positive" from "product_catalogue_prices" p join "catalogue_price_generations" g
          on g."currency_code" = p."currency_code" and g."served_generation" = p."generation"
        where p."currency_code" = 'PLN' and p."product_id" = ?`,
      [target],
    );
    expect(row?.has_positive).toBe(false);
    expect(results['targeted_ms']).toBeLessThan(60_000);
  }, 10 * 60_000);

  it('the predicate costs the restricted list little (R-16)', async () => {
    const restricted: AdminProductVisibilityScope = {
      kind: 'restricted',
      roleId: 'bench',
      category: { id: 'bench', name: 'bench' },
      conditions: [],
    };
    const gens = await sql<{ currency_code: string; served_generation: number }>(`select "currency_code", "served_generation" from "catalogue_price_generations"`);
    const scope: AdminProductVisibilityScope = {
      ...restricted,
      conditions: gens
        .filter((g) => ['PLN', 'EUR'].includes(g.currency_code.trim()))
        .map((g) => ({ currencyCode: g.currency_code.trim(), threshold: g.currency_code.trim() === 'PLN' ? ('gt_zero' as const) : ('gte_zero' as const), generation: g.served_generation })),
    } as AdminProductVisibilityScope;
    const predicate = scopePort(h).productPredicate(scope, { productId: '"p"."id"' });
    if (predicate.kind !== 'sql') throw new Error('expected a sql predicate');
    // Unrestricted and restricted interleaved, so a background load weighs on both sides alike.
    const time = async (kind: string, unrestricted: string, restricted: string, params: unknown[]) => {
      const samples = { unrestricted: [] as number[], restricted: [] as number[] };
      for (let i = 0; i < iterations; i += 1) {
        for (const [who, statement, p] of [
          ['unrestricted', unrestricted, []],
          ['restricted', restricted, params],
        ] as const) {
          const started = performance.now();
          await sql(statement, [...p]);
          samples[who].push(performance.now() - started);
        }
      }
      results[`${kind}_unrestricted_p95_ms`] = p95(samples.unrestricted);
      results[`${kind}_restricted_p95_ms`] = p95(samples.restricted);
    };
    const where = `p."deleted_at" is null`;
    await time(
      'count',
      `select count(*) from "products" p where ${where}`,
      `select count(*) from "products" p where ${where} and (${predicate.fragment.sql})`,
      predicate.fragment.params,
    );
    await time(
      'page',
      `select p."id" from "products" p where ${where} order by p."id" limit 50 offset 20000`,
      `select p."id" from "products" p where ${where} and (${predicate.fragment.sql}) order by p."id" limit 50 offset 20000`,
      predicate.fragment.params,
    );
    for (const kind of ['count', 'page']) {
      const r = results[`${kind}_restricted_p95_ms`]!;
      const u = results[`${kind}_unrestricted_p95_ms`]!;
      expect(r, kind).toBeLessThanOrEqual(Math.max(u + 50, 0));
      expect(r, kind).toBeLessThanOrEqual(300);
    }
  }, 10 * 60_000);

  it('the catalog admin list over HTTP costs a restricted admin little (R-16, T098)', async () => {
    // A real restricted administrator: category (PLN > 0, EUR ≥ 0) mapped to a role holding the
    // fail-closed permission — the scope comes from the request, as in production.
    const category = await call(h, 'POST', '/categories', {
      payload: {
        name: `bench ${Date.now()}`,
        conditions: [
          { currencyCode: 'PLN', threshold: 'gt_zero' },
          { currencyCode: 'EUR', threshold: 'gte_zero' },
        ],
      },
    });
    expect([200, 201], JSON.stringify(category.body)).toContain(category.status);
    const role = await roleWith(h, ['rfqs:handle', 'catalog:read', 'catalog:write'], 'pvrb');
    const mapped = await call(h, 'PUT', `/role-mappings/${role.roleId}`, { payload: { target: { kind: 'category', categoryId: category.body.data.id } } });
    expect(mapped.status, JSON.stringify(mapped.body)).toBe(200);
    const [first] = await sql<{ sku: string }>(`select "sku" from "products" where "id" = ?`, [productIds[0]!]);
    // `PVR-<stamp>-1`: every product whose number starts with 1 (about a fifth of the corpus).
    const search = `${first!.sku.slice(0, first!.sku.lastIndexOf('-') + 1)}1`;
    const LIST = '/api/v1/admin/catalog/products';
    type Body = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- a bench reads whatever envelope the route answers
    const surfaces: Record<string, { method: 'GET' | 'POST'; url: string; payload?: unknown; total: (body: Body) => number }> = {
      first_page: { method: 'GET', url: `${LIST}?pageSize=50&page=0`, total: (b) => b.pagination.total },
      deep_page: { method: 'GET', url: `${LIST}?pageSize=50&page=400`, total: (b) => b.pagination.total },
      counts: { method: 'GET', url: `${LIST}?pageSize=1`, total: (b) => b.counts.all },
      search: { method: 'GET', url: `${LIST}?pageSize=50&page=0&q=${encodeURIComponent(search)}`, total: (b) => b.pagination.total },
      // Select-all refuses more than 10 000 ids, so it selects `PVR-<stamp>-12…` (about 1 100).
      select_all: { method: 'POST', url: `${LIST}/resolve-ids`, payload: { q: `${search}2` }, total: (b) => b.data.total },
      global_search: {
        method: 'GET',
        url: `/api/v1/admin/global-search?q=${encodeURIComponent(search)}&entityTypes=catalog.product&language=en&limit=12`,
        total: (b) => {
          const group = b.data.groups.find((g: { entityType: string }) => g.entityType === 'catalog.product');
          if (!group) throw new Error('global search answered no catalog.product group');
          return group.hits.length as number;
        },
      },
    };
    for (const [name, s] of Object.entries(surfaces)) {
      const request = (cookies: Record<string, string>) =>
        h.app.inject({ method: s.method, url: s.url, cookies, ...(s.payload !== undefined ? { payload: s.payload as never } : {}) });
      // Not an empty page or a deny: the restricted answer is a real, smaller result (#140's trap).
      const admin = await request(ADMIN);
      const restricted = await request(role.cookies);
      expect(admin.statusCode, admin.body).toBe(200);
      expect(restricted.statusCode, restricted.body).toBe(200);
      const adminTotal = s.total(admin.json());
      const restrictedTotal = s.total(restricted.json());
      expect(restrictedTotal, name).toBeGreaterThan(0);
      if (name !== 'global_search') expect(restrictedTotal, name).toBeLessThan(adminTotal);
      if (name.endsWith('_page') || name === 'search') expect(restricted.json().data, name).toHaveLength(50);
      results[`http_${name}_total_unrestricted`] = adminTotal;
      results[`http_${name}_total_restricted`] = restrictedTotal;
      // Interleaved, so a background load drifting during the run weighs on both sides alike.
      const samples = { unrestricted: [] as number[], restricted: [] as number[] };
      for (let i = 0; i < iterations; i += 1) {
        for (const [who, cookies] of [
          ['unrestricted', ADMIN],
          ['restricted', role.cookies],
        ] as const) {
          const started = performance.now();
          const res = await request(cookies);
          samples[who].push(performance.now() - started);
          expect(res.statusCode).toBe(200);
        }
      }
      results[`http_${name}_unrestricted_p95_ms`] = p95(samples.unrestricted);
      results[`http_${name}_restricted_p95_ms`] = p95(samples.restricted);
    }
    await sql(`delete from "visibility_role_mappings" where "admin_role_id" = ?`, [role.roleId]);
    for (const name of Object.keys(surfaces)) {
      const r = results[`http_${name}_restricted_p95_ms`]!;
      const u = results[`http_${name}_unrestricted_p95_ms`]!;
      expect.soft(r, name).toBeLessThanOrEqual(u + 50);
      expect.soft(r, name).toBeLessThanOrEqual(300);
    }
  }, 30 * 60_000);

  /**
   * A rule attach on a channel that starts empty: the preview evaluates every product, the apply
   * admits the members one governor-token write each (with the admission's channel-status read,
   * R-11). Evaluated and admitted products per second are reported apart: only the second
   * carries the per-product writes.
   */
  it('website rule attach: evaluation and admission throughput (T098)', async () => {
    const channel = await createChannel(h, 'pvr-bench');
    const rule = await call(h, 'POST', '/product-rules', {
      payload: { name: `bench ${Date.now()}`, definition: { match: 'all', conditions: [{ kind: 'catalogue_price', currencyCode: 'PLN', threshold: 'gt_zero' }] } },
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(201);
    const preview = await call(h, 'POST', '/website-rules/previews', { payload: { kind: 'attach', productRuleId: rule.body.data.id, salesChannelIds: [channel] } });
    expect(preview.status, JSON.stringify(preview.body)).toBeLessThan(300);
    const previewId = preview.body.data.previewId as string;
    const [live] = await sql<{ n: number }>(`select count(*)::int as n from "products" where "deleted_at" is null`);
    let started = performance.now();
    await websiteRules(h).runPreview(previewId);
    const previewMs = performance.now() - started;
    const [joins] = await sql<{ n: number }>(`select count(*)::int as n from "website_rule_preview_changes" where "preview_id" = ? and "op" = 'join'`, [
      previewId,
    ]);
    const confirmed = await call(h, 'POST', `/website-rules/previews/${previewId}/confirm`, { cookies: ADMIN });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(202);
    // How much of the apply is the post-commit dispatch of the membership events to their
    // subscribers (search, page revalidation), which the bus awaits one by one.
    const bus = h.eventBus as unknown as { dispatch(name: string, payload: unknown): Promise<void> };
    const dispatch = bus.dispatch.bind(bus);
    let dispatchMs = 0;
    bus.dispatch = async (name, payload) => {
      const t = performance.now();
      try {
        return await dispatch(name, payload);
      } finally {
        if (name === 'sales_channels.membership_changed') dispatchMs += performance.now() - t;
      }
    };
    started = performance.now();
    const { applied } = await websiteRules(h).applyPreview(previewId).finally(() => {
      bus.dispatch = dispatch;
    });
    const applyMs = performance.now() - started;
    Object.assign(results, {
      rule_products_evaluated: live!.n,
      rule_preview_ms: Math.round(previewMs),
      rule_evaluated_per_s: Math.round(live!.n / (previewMs / 1000)),
      rule_admitted: applied,
      rule_apply_ms: Math.round(applyMs),
      rule_admitted_per_s: Math.round(applied / (applyMs / 1000)),
      rule_apply_event_dispatch_ms: Math.round(dispatchMs),
    });
    expect(applied).toBe(joins!.n);
    expect(applied).toBeGreaterThan(1000);
    await clearWebsiteRules(h);
  }, 60 * 60_000);

  it('SC-008 — during a designation rebuild nothing qualifies only through the rebuilding currency', async () => {
    const book = await ensureBaseBookSql(h.em(), 'USD');
    const [channel] = await sql<{ id: string }>(`select "id" from "sales_channels" limit 1`);
    // A designation the served USD flags were not built for: until the swap, USD meets nothing.
    await sql(
      `insert into "catalogue_price_designations" ("currency_code", "price_list_id", "sales_channel_id", "updated_at") values ('USD', ?, ?, now())`,
      [book, channel!.id],
    );
    const category = await sql<{ id: string }>(
      `insert into "visibility_categories" ("id", "name", "version", "created_at", "updated_at") values (gen_random_uuid(), 'USD only', 1, now(), now()) returning "id"`,
    );
    await sql(
      `insert into "visibility_category_conditions" ("id", "visibility_category_id", "currency_code", "threshold") values (gen_random_uuid(), ?, 'USD', 'gte_zero')`,
      [category[0]!.id],
    );
    const role = await roleWith(h, ['rfqs:handle']);
    await sql(`insert into "visibility_role_mappings" ("admin_role_id", "target", "visibility_category_id", "updated_at") values (?, 'category', ?, now())`, [
      role.roleId,
      category[0]!.id,
    ]);
    const scope = await scopePort(h).resolveScope(role.adminUserId);
    expect(scopePort(h).productPredicate(scope, { productId: '"p"."id"' })).toEqual({ kind: 'deny' });
  });
});
