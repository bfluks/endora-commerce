---
"@endora-commerce/mod-catalog": patch
"@endora-commerce/contracts": minor
---

A product joining or leaving a sales channel that a website rule governs (spec 193) now shows on the storefront from the next request in product listings, category pages, search and type-ahead. `@endora-commerce/mod-catalog`: when a batch of `sales_channels.membership_changed` events touches a governed channel, the storefront revalidation also drops the listing and search reads (`catalog:products`) once for that batch. The governed channels come from `productRuleGovernancePort`, read once per batch. A channel no rule governs keeps the 60 s cache window, and so does every channel while `product_visibility_rules` is off or absent. `@endora-commerce/contracts`: `CATALOG_PRODUCT_STOREFRONT_CACHE_TAGS.listings` (`'catalog:products'`) is added, the tag of every storefront product listing and search read.
