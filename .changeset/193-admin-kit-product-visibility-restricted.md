---
"@endora-commerce/admin-kit": minor
---

`@endora-commerce/admin-kit` lets a screen disable the actions the server refuses an administrator whose product visibility is restricted (`specs/193-product-visibility-rules/` FR-102):

- `useAuth()` gains `productVisibilityRestricted: boolean`, read from `GET /api/v1/admin/me`'s optional `productVisibilityRestricted: true`. It is `false` while signed out, for an unrestricted role, and whenever `product_visibility_rules` is absent or switched off, so a screen gates on it alone, never on the module's presence. A mapping made after sign-in shows from the next `refresh()`. `AdminMe` gains the optional `productVisibilityRestricted?: true`.
- `RowActionMenuItem` gains `disabledReason?: string`. Unlike `disabled`, which Radix skips on the arrow keys, the entry stays in the menu's keyboard order, is `aria-disabled`, shows the reason as a second line and carries it as its description, and does nothing when chosen; its accessible name stays `children`. Before: `<RowActionMenuItem disabled title={reason}>Impersonate</RowActionMenuItem>`. Now: `<RowActionMenuItem disabledReason={reason}>Impersonate</RowActionMenuItem>`.
