---
"@endora-commerce/mod-quote-requests": minor
---

Quote line screens, sixth review round:

- **Bundle key removed.** `lineGroups.addProduct` is gone from the `quote_requests` bundle (English and Polish): no screen has read it since each section's *Add products* replaced a group's *Add product*. The `orders` bundle keeps its own `lineGroups.addProduct`. Code of your own that read the `quote_requests` key gets the key back as its text.
- **Separator names.** On *Modify* and the create screen a separator's drag handle is named *Reorder separator “X”* and its menu *Move separator “X”* (Polish *Zmień położenie separatora „X”*, *Przenieś separator „X”*), instead of *Move line Separator: X* and *Move Separator: X*. `quoteLines.separator.ariaRow`, the separator's row name and the name in its move announcements, reads *Separator “X”* (Polish *separator „X”*); two keys are added, `quoteLines.separator.handle` and `quoteLines.separator.moveMenu`. The Polish `lineGroups.announce.atStart` and `atEnd` put the name last (*To już pierwsze miejsce: {name}.*), and `cancelled` puts it after a colon. An override of the changed texts keeps its own wording.
- **Lines carried from a base quote** read like a line on *Overview*: the variant beside the product name, the customer's note under the *Customer's note:* label, and the variant in every name that carries the product (link, quantity, agreed price, description, move, *Remove*), so two variants of one product differ. *Modify* names its lines the same way. Packaging is shown as before.
- **Layout.** The create screen's group names, separator titles and section rows take the width *Modify* gives them (40rem, never more than the visible part of the table; `STICKY_SPAN_EDIT_CONTENT`), instead of about 236 px from 768 to 1366 px. The sticky product, total and action cells clip their background to the padding box, so the row dividers run through them in a browser that paints a positioned cell over the table's collapsed borders.
- **Setting description.** `quote_requests.kind_attribute` now says, as `quote_requests.line_attribute_columns` does, that every administrator who may open a quote sees the attribute's values in the summary.

Needs the `@endora-commerce/admin-kit` release whose `LineGroupsEditor` takes `getLineMoveLabels`.
