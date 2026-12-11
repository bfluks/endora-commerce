import type { FastifyReply, FastifyRequest } from 'fastify';
import { ERROR_CODES, PRODUCT_VISIBILITY_RESTRICTED_REASON } from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';
import type { PlatformLogger } from '@endora-commerce/platform/kernel';

/**
 * `specs/202-product-visibility-rules/` D27 (FR-087, P2; threat model TM-22) — the product feed
 * actions a restricted administrator is refused.
 *
 * A feed's file holds every product of its selection, prices included, whatever the caller's
 * product visibility. So while `product_visibility_rules` is present and on, an administrator whose
 * role is mapped to a visibility category, or fail-closed, may not create or duplicate a feed (both
 * hand back a token and a public URL), rotate its token, download its files or save its delivery
 * settings. Every other feed action is unchanged: edit and generate hand no file to the caller, and
 * the delivery connection test delivers no product data.
 */

/** The five refusals, by their `details.code`; each selects an `_i18n` `FORBIDDEN` token. */
export const PRODUCT_FEED_REFUSAL_CODES = [
  'product_visibility_restricted_product_feed_create',
  'product_visibility_restricted_product_feed_duplicate',
  'product_visibility_restricted_product_feed_token_rotate',
  'product_visibility_restricted_product_feed_download',
  'product_visibility_restricted_product_feed_delivery_update',
] as const;

export type ProductFeedRefusalCode = (typeof PRODUCT_FEED_REFUSAL_CODES)[number];

/**
 * FR-087's English sentences, verbatim. The envelope replaces them with the translation of
 * `errors.FORBIDDEN.<code>` in the administrator's language; none names a category, a condition or
 * a product, nor says whether the role is mapped or fail-closed.
 */
const SENTENCES: Readonly<Record<ProductFeedRefusalCode, string>> = {
  product_visibility_restricted_product_feed_create:
    'Your role has limited product visibility, so it cannot create product feeds. Ask an administrator with full product visibility.',
  product_visibility_restricted_product_feed_duplicate:
    'Your role has limited product visibility, so it cannot duplicate product feeds. Ask an administrator with full product visibility.',
  product_visibility_restricted_product_feed_token_rotate:
    "Your role has limited product visibility, so it cannot replace a product feed's link. Ask an administrator with full product visibility.",
  product_visibility_restricted_product_feed_download:
    'Your role has limited product visibility, so it cannot download product feed files. Ask an administrator with full product visibility.',
  product_visibility_restricted_product_feed_delivery_update:
    "Your role has limited product visibility, so it cannot save a product feed's delivery settings. Ask an administrator with full product visibility.",
};

/** The action each refusal reports on the module's log. */
const ACTIONS: Readonly<Record<ProductFeedRefusalCode, string>> = {
  product_visibility_restricted_product_feed_create: 'product_feed.create',
  product_visibility_restricted_product_feed_duplicate: 'product_feed.duplicate',
  product_visibility_restricted_product_feed_token_rotate: 'product_feed.token_rotate',
  product_visibility_restricted_product_feed_download: 'product_feed.download',
  product_visibility_restricted_product_feed_delivery_update: 'product_feed.delivery_update',
};

/**
 * Whether an administrator's product visibility is restricted: their role is mapped to a
 * category, or fail-closed.
 *
 * The composition answers it from `product_visibility_rules` through the `degrades-without` shell:
 * with that module absent, disabled or switched off nobody is restricted. Read per request, never
 * cached (FR-060: a mapping change applies on the next request). A failure is not caught.
 */
export interface ProductFeedActorRestriction {
  isRestricted(adminUserId: string): Promise<boolean>;
}

/** A Fastify pre-handler refusing a restricted administrator one product feed action. */
export type ProductFeedRefusalPreHandler = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

/** Builds the pre-handler for one of the five codes; a sixth code does not compile. */
export type RefuseRestrictedProductFeedAction = (code: ProductFeedRefusalCode) => ProductFeedRefusalPreHandler;

/**
 * The pre-handler factory. Place what it returns **second** in a route's `preHandler` array, right
 * after `requireAdmin(PRODUCT_FEEDS_WRITE_PERMISSION)` (which stays first: it is the marked admin
 * guard `buildServer` looks for, and the actor is an administrator only once it has passed).
 *
 * - FR-087 — a restricted administrator is answered `403 FORBIDDEN` with `details` exactly
 *   `{ reason: 'product_visibility_restricted', code }` and the code's sentence; one `warn` line
 *   names the administrator, the action and the reason, and nothing about the feed, the run or a
 *   category. Nothing is written or audited.
 * - P2 — it reads nothing but the acting administrator: no params, no body, no feed, no run. So it
 *   precedes every lookup and the body parse of the six routes, and the answer is the same whether
 *   the feed or the run exists and whether the body is valid.
 * - TM-22 — the restriction read is **not caught**. A failure rejects the request (a 5xx), and
 *   never reads as unrestricted, which would hand out the file.
 */
export function createProductFeedRefusal(deps: {
  restriction: ProductFeedActorRestriction;
  resolveAdminUserId: (request: FastifyRequest) => string;
  log: Pick<PlatformLogger, 'warn'>;
}): RefuseRestrictedProductFeedAction {
  return (code) => async (request) => {
    const adminUserId = deps.resolveAdminUserId(request);
    if (!(await deps.restriction.isRestricted(adminUserId))) return;
    deps.log.warn(
      { adminUserId, action: ACTIONS[code], reason: PRODUCT_VISIBILITY_RESTRICTED_REASON },
      `${ACTIONS[code]} refused: the administrator has restricted product visibility`,
    );
    throw new HttpError(403, ERROR_CODES.FORBIDDEN, SENTENCES[code], {
      reason: PRODUCT_VISIBILITY_RESTRICTED_REASON,
      code,
    });
  };
}
