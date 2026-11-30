---
"@endora-commerce/contracts": patch
---

The contract-surface entries spec 193 adds to `@endora-commerce/contracts`, as `specs/conventions/contract-surface.md` derives them, for an overlay or integration deciding what it may depend on:

- **Port container names (frozen):** `adminProductVisibilityPort` and `productRuleGovernancePort` (owner `product_visibility_rules`), `catalogueReferencePricePort` (owner `price_lists`).
- **Port methods (stable, call):** `AdminProductVisibilityPort.resolveScope`, `systemScope`, `productPredicate`, `variantPredicate`, `filterVisible`, `checkLines`; `ProductRuleGovernancePort.governedChannels`, `meetsRule`, `excludedOnlyByRule`; `CatalogueReferencePricePort.resolve`, `designationStatus`, `designationStatuses`, `changeWatermark`, `designatableBooks`.
- **Hookable action ids (frozen `action` / `objectType`, additive-only `phases`):** the six refs of `CATALOG_HOOKABLE_ACTIONS` — `product.update`, `product.restore`, `product.bulk_update.undo`, `product.scopes.update`, `product.scoped_values.save`, `product.scoped_values.import`, each `beforeCommit`; their hook data `ProductStatusHookData` is additive-only.

None of them is `@deprecated`. The kernel's membership-governor types and the `onGoverned`, `governorToken` and `source` options of `SalesChannelMembershipPort` mutations are published on `@endora-commerce/platform/kernel`, whose barrels `check:platform-surface` holds; they are not contract-surface entries. The event `price_lists.catalogue_prices_changed` is a domain event with its own rule (a removed field is a new versioned event).
