---
"@endora-commerce/contracts": minor
---

`adminOrderRowSchema` gains the optional `externalReferences: { system, reference }[]` (`specs/227-list-layouts/` FR-045): the number each external system gave the order, ordered by system, answered by `GET /api/v1/admin/orders` only. `OrderListRow`, the row of `orderListPort`, is unchanged.
