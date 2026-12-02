import { describe, expect, it } from 'vitest';
import type { AdminProductVisibilityPort, AdminProductVisibilityScope } from '@endora-commerce/contracts';
import { createQuoteLineVisibility } from './admin-product-visibility.js';

/**
 * Spec 193 T084 (research R-23 decision 2) — the `quote_requests` shell over
 * `adminProductVisibilityPort`: the owner's absence and the system scope (no administrator) never
 * reach the port; a restricted operator's lines go to the port's one raise site.
 */
const ADMIN_ID = '00000000-0000-4000-8000-0000000000a9';
const ADMIN = { kind: 'admin', adminUserId: ADMIN_ID } as const;
const P = '0e8a3b2c-1111-4222-8333-abcdefabcdef';
const LINES = [{ productId: P, variantId: null, path: 'items.0' }];
const RESTRICTED: AdminProductVisibilityScope = {
  kind: 'restricted',
  roleId: '00000000-0000-4000-8000-0000000000a1',
  category: { id: '00000000-0000-4000-8000-0000000000c1', name: 'Wholesale' },
  conditions: [{ currencyCode: 'PLN', threshold: 'gt_zero', generation: 1 }],
};
const untouchable = (): AdminProductVisibilityPort => {
  throw new Error('the port was resolved');
};

describe('quote_requests — the admin product visibility shell (spec 193 T084)', () => {
  it('module absent: never resolves the port', async () => {
    const shell = createQuoteLineVisibility({ isPresent: () => false, port: untouchable });
    await expect(shell.assertLinesInCategory(ADMIN, LINES)).resolves.toBeUndefined();
  });

  it('the named system scope — never "unrestricted" by default, and never asks the port', async () => {
    const shell = createQuoteLineVisibility({ isPresent: () => true, port: untouchable });
    await expect(shell.assertLinesInCategory({ kind: 'system' }, LINES)).resolves.toBeUndefined();
  });

  it('security review 3a — an administrator without an id is refused, never read as the system scope', async () => {
    const shell = createQuoteLineVisibility({ isPresent: () => true, port: untouchable });
    const nameless = { kind: 'admin', adminUserId: null } as unknown as typeof ADMIN;
    await expect(shell.assertLinesInCategory(nameless, LINES)).rejects.toThrow(/administrator id/);
  });

  it('a restricted operator: the port judges the lines, and its refusal is not caught', async () => {
    const refusal = new Error('PRODUCT_NOT_IN_VISIBILITY_CATEGORY');
    const asked: unknown[] = [];
    const port = {
      resolveScope: async () => RESTRICTED,
      assertLinesInCategory: async (scope: AdminProductVisibilityScope, lines: unknown) => {
        asked.push({ scope, lines });
        throw refusal;
      },
    } as unknown as AdminProductVisibilityPort;
    const shell = createQuoteLineVisibility({ isPresent: () => true, port: () => port });
    await expect(shell.assertLinesInCategory(ADMIN, LINES)).rejects.toBe(refusal);
    expect(asked).toEqual([{ scope: RESTRICTED, lines: LINES }]);
  });
});
