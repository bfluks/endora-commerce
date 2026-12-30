---
"@endora-commerce/admin-kit": minor
---

A list layout control (`specs/227-list-layouts/`). `useListLayout({ listId, columns })` answers the columns to draw from the administrator's own layout, else the built-in one, and `ListLayoutButton` opens the *Columns* dialog to show, hide and reorder them by drag, keyboard or touch buttons, and to restore the default; every change is remembered at once. `LayoutColumn` extends `ResponsiveColumn` with `label`, `builtIn` and `identifying`. Also exported: the pure `resolveLayout` and `nextStoredLayout`, `withContextualColumn` for a column a filter brings with it, and from `@endora-commerce/admin-kit/lib` the `useListLayoutPreference(listId)` hook and the store method `setListLayout`.
