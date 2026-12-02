import { describe, expect, it } from 'vitest';
import type { AdminProductVisibilityPort, AdminProductVisibilityScope } from '@endora-commerce/contracts';
import { assertOrderLinesInCategory, createOrderLineVisibility, orderLineRefs } from './admin-product-visibility.js';

/**
 * Spec 193 T081 (research R-23 decision 3) — the `orders` shell over `adminProductVisibilityPort`:
 * the owner's absence and the system scope never reach the port, a restricted scope is refused by
 * the port's one raise site, and a service composed without the shell refuses an administrator.
 */
const ADMIN_ID = '00000000-0000-4000-8000-0000000000a9';
const P = '0e8a3b2c-1111-4222-8333-abcdefabcdef';
const RESTRICTED: AdminProductVisibilityScope = {
  kind: 'restricted',
  roleId: '00000000-0000-4000-8000-0000000000a1',
  category: { id: '00000000-0000-4000-8000-0000000000c1', name: 'Wholesale' },
  conditions: [{ currencyCode: 'PLN', threshold: 'gt_zero', generation: 1 }],
};

const untouchable = (): AdminProductVisibilityPort => {
  throw new Error('the port was resolved');
};

describe('orders — the admin product visibility shell (spec 193 T081)', () => {
  it('module absent: never resolves the port', async () => {
    const shell = createOrderLineVisibility({ isPresent: () => false, port: untouchable });
    await expect(shell.assertLinesInCategory(ADMIN_ID, orderLineRefs([{ productId: P }]))).resolves.toBeUndefined();
  });

  it('no administrator is the system scope: never resolves the port', async () => {
    const shell = createOrderLineVisibility({ isPresent: () => true, port: untouchable });
    await expect(shell.assertLinesInCategory(null, orderLineRefs([{ productId: P }]))).resolves.toBeUndefined();
  });

  it('a restricted administrator: the port judges the lines with their paths', async () => {
    const asked: unknown[] = [];
    const refusal = new Error('PRODUCT_NOT_IN_VISIBILITY_CATEGORY');
    const port = {
      resolveScope: async () => RESTRICTED,
      assertLinesInCategory: async (scope: AdminProductVisibilityScope, lines: unknown) => {
        asked.push({ scope, lines });
        throw refusal;
      },
    } as unknown as AdminProductVisibilityPort;
    const shell = createOrderLineVisibility({ isPresent: () => true, port: () => port });
    await expect(
      shell.assertLinesInCategory(ADMIN_ID, orderLineRefs([{ productId: P }, { productId: P, variantId: P }])),
    ).rejects.toBe(refusal);
    expect(asked).toEqual([
      {
        scope: RESTRICTED,
        lines: [
          { productId: P, variantId: null, path: 'items.0' },
          { productId: P, variantId: P, path: 'items.1' },
        ],
      },
    ]);
  });

  it('a service composed without the shell refuses an administrator, and asks nothing for the system', async () => {
    await expect(assertOrderLinesInCategory(undefined, ADMIN_ID, orderLineRefs([{ productId: P }]))).rejects.toThrow(/not composed/);
    await expect(assertOrderLinesInCategory(undefined, null, orderLineRefs([{ productId: P }]))).resolves.toBeUndefined();
  });
});
