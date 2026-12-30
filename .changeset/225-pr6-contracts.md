---
"@endora-commerce/contracts": minor
---

Closure filters on the admin quote list and the decline report (`specs/225-quote-decline-reasons/`):

- `adminQuoteRequestListQuerySchema` takes optional `beingChanged` (`'true'`), `closedBy` (`customer` | `admin`), `declineReason` (a reason code), `withoutDeclineReason` (`'true'`), `closedFrom` and `closedTo` (`YYYY-MM-DD`). A reason together with `withoutDeclineReason`, and a period that ends before it starts, are refused. The schema is now a refined object: `.pick()`, `.omit()` and `.partial()` throw on it; `.shape` and `.extend()` with new keys still work.
- `quoteCalendarDaySchema` (a day the calendar has, before 9999-12-31), `adminQuoteDeclineReportQuerySchema` (`{ from, to }`, both required) and `adminQuoteDeclineReportSchema` with its types.
