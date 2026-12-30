---
"@endora-commerce/mod-orders": minor
---

The admin order list's rows carry `externalReferences`, the number each external system gave the order, ordered by system; a system that has not answered with a number is left out (`specs/227-list-layouts/` FR-045). They are read for the whole page at once, under the same tenant scope as the rows. `OrderListService.list` takes a fourth argument, `{ adminColumns: true }`, which only the admin list route passes: the CSV export, the buyer's order history, the customer panel and `orderListPort` answer exactly what they answered before.
