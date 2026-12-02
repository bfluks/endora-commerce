---
"@endora-commerce/contracts": minor
"@endora-commerce/mod-product-visibility-rules": minor
"@endora-commerce/mod-orders": minor
"@endora-commerce/mod-quote-requests": minor
---

Order and quote lines are checked against an administrator's visibility category (spec 193, Phase 9a-1). `AdminProductVisibilityPort` in `@endora-commerce/contracts` gains `assertLinesInCategory(scope, lines)`, the one raise site of the new `422 PRODUCT_NOT_IN_VISIBILITY_CATEGORY` (its `details` are `[{ path: 'items.<i>' }]`, one entry per refused line and nothing else), and `noFixedPrice(scope, productIds)`, which answers an empty set until the marker lands; `createDegradingAdminProductVisibility` answers both and `checkLines` without the port for an absent module or a scope that narrows nothing. `@endora-commerce/mod-orders` refuses such a line on the admin create, preview, reorder and clone-to-quote before anything is written; the buyer's reorder and clone and the API-key order intake are unchanged. `@endora-commerce/mod-quote-requests` refuses it on the operator's create (before the business id is numbered) and on a modify for a new line or a line whose variant changes, through the admin route and `quoteRequestCommandPort` alike; a caller with no administrator is never refused, and the share re-checks nothing. Both modules declare `adminProductVisibilityPort` `degrades-without`: with `product_visibility_rules` off nothing is checked.
