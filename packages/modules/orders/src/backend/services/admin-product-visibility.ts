import {
  createDegradingAdminProductVisibility,
  SYSTEM_ADMIN_PRODUCT_SCOPE,
  type AdminProductVisibilityPort,
} from '@endora-commerce/contracts';

/** One order line as the refusal names it: `path` is `items.<i>`, the line's index as the caller sent or listed it. */
export interface OrderLineRef {
  readonly productId: string;
  readonly variantId?: string | null | undefined;
  readonly path: string;
}

/**
 * Spec 193 Phase 9a (T081, research R-23 decision 3; FR-037, FR-039) — what `orders` asks of
 * `product_visibility_rules`: whether an administrator may put these lines on an order. The shared
 * `degrades-without` shell (`createDegradingAdminProductVisibility`, contracts) decides the owner's
 * absence in front of the port — absent, every scope is the system's and nothing is refused — and a
 * call made while it is present is not caught (TM-3 (4)): a scope that cannot be read answers 5xx,
 * never an unchecked order.
 */
export interface OrderLineVisibility {
  /**
   * Resolves when the administrator may order every line; otherwise throws `422
   * PRODUCT_NOT_IN_VISIBILITY_CATEGORY` with `details = [{ path }]` (raised by the port, TM-15).
   * `adminUserId === null` is the explicit system scope and refuses nothing.
   */
  assertLinesInCategory(adminUserId: string | null, lines: readonly OrderLineRef[]): Promise<void>;
}

export function createOrderLineVisibility(deps: {
  isPresent: () => boolean;
  port: () => AdminProductVisibilityPort;
}): OrderLineVisibility {
  const base = createDegradingAdminProductVisibility(deps);
  return {
    async assertLinesInCategory(adminUserId, lines) {
      if (lines.length === 0) return;
      const scope = adminUserId === null ? SYSTEM_ADMIN_PRODUCT_SCOPE : await base.scopeFor(adminUserId);
      await base.assertLinesInCategory(
        scope,
        lines.map((line) => ({ productId: line.productId, variantId: line.variantId ?? null, path: line.path })),
      );
    },
  };
}

/** `items` as the refusal names them: `items.<i>` by their index in the list given. */
export function orderLineRefs(items: ReadonlyArray<{ productId: string; variantId?: string | null | undefined }>): OrderLineRef[] {
  return items.map((item, index) => ({ productId: item.productId, variantId: item.variantId ?? null, path: `items.${index}` }));
}

/**
 * The check as a service runs it for an administrator's request. A service composed without the
 * dependency (a unit test's) refuses an administrator's lines rather than letting them through
 * unchecked; with no administrator (`null`, the system scope) nothing is asked.
 */
export async function assertOrderLinesInCategory(
  visibility: OrderLineVisibility | undefined,
  adminUserId: string | null,
  lines: readonly OrderLineRef[],
): Promise<void> {
  if (adminUserId === null) return;
  if (!visibility) {
    throw new Error('orders: the admin product visibility check is not composed, so an administrator’s order lines cannot be checked.');
  }
  await visibility.assertLinesInCategory(adminUserId, lines);
}
