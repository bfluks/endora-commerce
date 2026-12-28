---
"@endora-commerce/mod-quote-requests": minor
---

On the *Create quote request* screen opened for a quote based on another one (`?baseQuoteId=`), the carried lines and separators are ordinary rows of the quote line table:

- A carried line's description is its own *Description for the customer* field, prefilled from the base line: edited like any other, trimmed, and left out when blank. Its variant, its packaging and the customer's note stay read-only under the product name, and `lineNote` and `baseLineId` are sent back unchanged. The thumbnail, product code and attribute columns are read for the base line's variant when it has one.
- A carried separator starts at the place the base quote had it and is then moved, renamed and removed like a separator added on the screen; the create sends it as any other.
- Moving a carried line to another group, removing it, or adding its product again keeps the rule of the server: only the carried line names its base line, never a line added on the screen. Accessories are suggested only for products added on the screen, not for carried lines.
- Copied agreed prices still hold on a channel in the base quote's currency and are cleared, with a status line, by a channel of another currency; descriptions and separators stay.

The screen's own minimal separator headings are gone, and with them the bundle keys `base.create.separator` and `base.create.separatorRemove` (English and Polish).
