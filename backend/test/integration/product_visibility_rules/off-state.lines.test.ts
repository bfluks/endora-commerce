import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminProductVisibilityPort } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { withModuleOff } from '../../helpers/off-state.js';
import { SEED_PRODUCT_101_ID, SEED_PRODUCT_102_ID } from '../../helpers/seed-catalog.js';
import {
  SEED_ADDRESS_BILLING_ID,
  SEED_ADDRESS_DELIVERY_ID,
  SEED_DELIVERY_METHOD_ID,
  SEED_PAYMENT_METHOD_ID,
} from '../../helpers/seed-commerce.js';
import { TEST_CUSTOMER_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { setupVisibilityLinesFixture, type VisibilityLinesFixture } from '../../helpers/visibility-lines-fixture.js';
import { ADMIN, scopePort } from './fixtures.js';

const CODE = 'PRODUCT_NOT_IN_VISIBILITY_CATEGORY';
const QR = '/api/v1/admin/quote-requests';
const AXES = ['deactivated', 'platform-unavailable'] as const;
const PORT_METHODS = ['resolveScope', 'checkLines', 'assertLinesInCategory', 'noFixedPrice', 'filterVisible'] as const;

/**
 * Spec 193 T088 (FR-073, SC-003; Constitution XVII) — with `product_visibility_rules` off, on
 * either axis, the order paths (admin create, preview, reorder, clone-to-quote) and the operator
 * quote create and modify refuse nothing a restricted administrator sends, and no answer carries a
 * `noFixedPrice` field (its list half is extended in T085). The `orders` and `quote_requests`
 * shells decide the owner's absence in front of the port: not one port method is called while the
 * module is off. Present but failing, the check answers 5xx — never an unchecked write (TM-3 (4)).
 */
describe('off state — order and quote lines are not checked with the module off (spec 193, T088)', () => {
  let h: BackendServerHandle;
  let fx: VisibilityLinesFixture;
  let orderId: string;
  const calls: string[] = [];
  let restore: (() => void) | undefined;

  const sql = <T>(query: string, params: unknown[] = []) => h.em().getConnection().execute<T[]>(query, params);
  const completeActiveBaskets = () =>
    sql(`update "carts" set "status" = 'completed' where "customer_account_id" = ? and "status" = 'active'`, [TEST_CUSTOMER_ID]);
  const inject = async (method: 'POST' | 'PATCH', url: string, payload?: unknown, version?: number) => {
    const res = await h.app.inject({
      method,
      url,
      cookies: fx.restricted.cookies,
      ...(payload !== undefined ? { payload: payload as never } : {}),
      ...(version !== undefined ? { headers: { 'if-match': `"${version}"` } } : {}),
    });
    return { status: res.statusCode, raw: res.body, body: res.body ? res.json() : null };
  };
  const hiddenLines = () => [
    { productId: SEED_PRODUCT_102_ID, quantity: 1 },
    { productId: fx.cfg.id, variantId: fx.cfg.blue, quantity: 1 },
  ];

  /** Every path of 9a-1, as the restricted administrator, with lines outside the category. */
  const everyPath = async () => {
    await completeActiveBaskets();
    const answers: Array<{ path: string; status: number; raw: string }> = [];
    const keep = (path: string, res: { status: number; raw: string }) => answers.push({ path, status: res.status, raw: res.raw });
    keep(
      'create',
      await inject('POST', '/api/v1/admin/orders', {
        customerAccountId: TEST_CUSTOMER_ID,
        salesChannelId: fx.channelId,
        items: hiddenLines(),
        deliveryMethodId: SEED_DELIVERY_METHOD_ID,
        paymentMethodId: SEED_PAYMENT_METHOD_ID,
        deliveryAddressId: SEED_ADDRESS_DELIVERY_ID,
        billingAddressId: SEED_ADDRESS_BILLING_ID,
      }),
    );
    await completeActiveBaskets();
    keep('preview', await inject('POST', '/api/v1/admin/orders/preview', { customerAccountId: TEST_CUSTOMER_ID, salesChannelId: fx.channelId, items: hiddenLines() }));
    keep('reorder', await inject('POST', `/api/v1/admin/orders/${orderId}/reorder`));
    await completeActiveBaskets();
    keep('clone-to-quote', await inject('POST', `/api/v1/admin/orders/${orderId}/clone-to-quote`));
    const quote = await inject('POST', QR, { organizationId: TEST_ORGANIZATION_ID, customerAccountId: TEST_CUSTOMER_ID, items: hiddenLines() });
    keep('quote create', quote);
    if (quote.status === 201) {
      keep(
        'quote modify',
        await inject(
          'PATCH',
          `${QR}/${quote.body.data.id}`,
          { items: [...hiddenLines(), { productId: SEED_PRODUCT_102_ID, quantity: 5 }] },
          quote.body.data.version,
        ),
      );
    }
    return answers;
  };

  beforeAll(async () => {
    h = await setupBackendServer();
    fx = await setupVisibilityLinesFixture(h);
    const placed = await h.app.inject({
      method: 'POST',
      url: '/api/v1/admin/orders',
      cookies: ADMIN,
      payload: {
        customerAccountId: TEST_CUSTOMER_ID,
        salesChannelId: fx.channelId,
        items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1 }, ...hiddenLines()],
        deliveryMethodId: SEED_DELIVERY_METHOD_ID,
        paymentMethodId: SEED_PAYMENT_METHOD_ID,
        deliveryAddressId: SEED_ADDRESS_DELIVERY_ID,
        billingAddressId: SEED_ADDRESS_BILLING_ID,
      },
    });
    expect(placed.statusCode, placed.body).toBe(201);
    orderId = placed.json().data.id;

    // Record every call the port gets: the shells must not make one while the module is off.
    const port = scopePort(h) as unknown as Record<string, (...args: unknown[]) => unknown>;
    const originals = Object.fromEntries(PORT_METHODS.map((name) => [name, port[name]!]));
    for (const name of PORT_METHODS) {
      port[name] = function (this: unknown, ...args: unknown[]) {
        calls.push(name);
        return originals[name]!.apply(this, args);
      };
    }
    restore = () => {
      for (const name of PORT_METHODS) port[name] = originals[name]!;
    };
  }, 5 * 60_000);

  beforeEach(() => {
    calls.length = 0;
  });

  afterAll(async () => {
    restore?.();
    if (!h) return;
    await completeActiveBaskets();
    await fx?.teardown();
    await teardownBackendServer(h);
  });

  it('on: every path refuses the out-of-category lines (the baseline the off state is measured against)', async () => {
    const answers = await everyPath();
    for (const answer of answers) {
      expect(answer.status, `${answer.path}: ${answer.raw}`).toBe(422);
      expect(answer.raw, answer.path).toContain(CODE);
    }
    expect(answers.map((a) => a.path)).toEqual(['create', 'preview', 'reorder', 'clone-to-quote', 'quote create']);
    expect(calls).toContain('assertLinesInCategory');
  });

  it.each(AXES)('%s: every path accepts the lines, carries no marker, and never calls the port', async (axis) => {
    const answers = await withModuleOff('product_visibility_rules', axis, everyPath);
    expect(answers.map((a) => a.path)).toEqual(['create', 'preview', 'reorder', 'clone-to-quote', 'quote create', 'quote modify']);
    for (const answer of answers) {
      expect(answer.status, `${answer.path}: ${answer.raw}`).toBeLessThan(300);
      expect(answer.raw, answer.path).not.toContain(CODE);
      expect(answer.raw, answer.path).not.toContain('noFixedPrice');
    }
    expect(calls).toEqual([]);
  });

  it('TM-3 (4): present but failing, the check answers 5xx — never an unchecked write', async () => {
    const port = scopePort(h) as AdminProductVisibilityPort;
    const original = port.resolveScope;
    port.resolveScope = async () => {
      throw new Error('visibility scope unreadable (test)');
    };
    try {
      const answers = await everyPath();
      for (const answer of answers) expect(answer.status, `${answer.path}: ${answer.raw}`).toBeGreaterThanOrEqual(500);
    } finally {
      port.resolveScope = original;
    }
  });
});
