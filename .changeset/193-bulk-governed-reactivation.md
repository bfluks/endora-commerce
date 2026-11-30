---
"@endora-commerce/mod-catalog": minor
"@endora-commerce/contracts": minor
---

`@endora-commerce/mod-catalog`'s bulk product update never switches on a product that is on a sales channel a `product_visibility_rules` website rule governs (spec 193 FR-059). Each product write of a bulk edit runs `product.bulk_update.item`, which is not hookable, so the rule's reactivation hook cannot take such a product off the channel until it re-admits it. A bulk edit — inline, queued, and the assistant tools that write through it — that would move such a product's global status from inactive to active (not archived), or its channel status to active on that governed channel, now fails that product with reason `governed_reactivation` and `details.code` `PRODUCT_REACTIVATION_GOVERNED` and writes nothing for it; the other products of the batch proceed. The operator changes the status in the product editor, whose write the rule sees. Governed is the kernel membership governor's answer: with the module off or absent nothing is refused. Bulk restore from the archive, a bulk channel status of a product not on the channel, and the bulk undo are unchanged. `ProductUpdateGate.beforeReactivation` is added (only the bulk edit passes it).

`@endora-commerce/contracts` adds `ERROR_CODES.PRODUCT_REACTIVATION_GOVERNED` and the bulk result reason `governed_reactivation` (`bulkUpdateProductResultSchema`). A consumer switching exhaustively over `reason` gains one case.
