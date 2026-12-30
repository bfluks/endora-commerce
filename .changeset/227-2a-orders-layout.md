---
"@endora-commerce/mod-orders": minor
---

The order list's columns follow the administrator's own layout, remembered on every device, through the kit's *Columns* dialog, which replaces the column picker (`specs/227-list-layouts/`). With nothing stored the list shows today's columns in today's order; row selection and the row menu stay outside the layout. A new *External reference* column shows each external system's number for the order. A saved view's columns show while it is selected, drawn in the built-in order, and the own layout returns when it is cleared or deleted; a view that names no columns now keeps the reader's layout instead of the default columns. New `orders` messages `list.column.externalReference` in English and Polish; the module page describes the list's columns.
