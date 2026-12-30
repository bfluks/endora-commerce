---
"@endora-commerce/mod-projects": patch
---

An order that joins its quote's project by itself (`specs/223-project-value-and-parties/` FR-018) joins it only while the quote is still linked there: the join asks again under the project's lock, so a quote unlinked or moved to another project in between no longer leaves the order in the first one. The order is tried again after a minute and follows the quote, or stays out when the quote is in no project.

A failed attempt that will be tried again is now logged as a warning, with the same details; the one line logged as an error is the one that gives an order up after 7 days, as the release that added the join says.
