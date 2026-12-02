import {
  createDegradingAdminProductVisibility,
  SYSTEM_ADMIN_PRODUCT_SCOPE,
  type AdminProductVisibilityPort,
} from '@endora-commerce/contracts';

/** One quote line as the refusal names it: `path` is `items.<i>`, the line's index in the body. */
export interface QuoteLineRef {
  readonly productId: string;
  readonly variantId: string | null;
  readonly path: string;
}

/**
 * Spec 193 Phase 9a (T084, research R-23 decision 2; FR-041, FR-042) — what `quote_requests`
 * asks of `product_visibility_rules`: whether the operator may put these lines on a quote. The
 * shared `degrades-without` shell (`createDegradingAdminProductVisibility`, contracts) decides the
 * owner's absence in front of the port — absent, every scope is the system's and nothing is
 * refused — and a call made while it is present is not caught (TM-3 (4)).
 */
export interface QuoteLineVisibility {
  /**
   * Resolves when the operator may quote every line; otherwise throws `422
   * PRODUCT_NOT_IN_VISIBILITY_CATEGORY` with `details = [{ path }]` (raised by the port, TM-15).
   * `adminUserId === null` — a worker or an integration on `quoteRequestCommandPort` — is the
   * explicit system scope and refuses nothing.
   */
  assertLinesInCategory(adminUserId: string | null, lines: readonly QuoteLineRef[]): Promise<void>;
}

export function createQuoteLineVisibility(deps: {
  isPresent: () => boolean;
  port: () => AdminProductVisibilityPort;
}): QuoteLineVisibility {
  const base = createDegradingAdminProductVisibility(deps);
  return {
    async assertLinesInCategory(adminUserId, lines) {
      if (lines.length === 0) return;
      const scope = adminUserId === null ? SYSTEM_ADMIN_PRODUCT_SCOPE : await base.scopeFor(adminUserId);
      await base.assertLinesInCategory(scope, lines);
    },
  };
}
