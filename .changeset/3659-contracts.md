---
"@endora-commerce/contracts": minor
---

New: `quoteRequestListStatusSchema` and the types `QuoteRequestListStatusFilter` and `QuoteRequestListStatus` — the one status a row of the admin quote request list shows (`unshared`, `awaiting_customer`, `Pending`, `Approved`, `Completed`, `Canceled`, `Expired`, `Superseded`). `adminQuoteRequestListQuerySchema.status` takes these names, and still `Created from admin`; its parsed type is now `QuoteRequestListStatusFilter[]` instead of `RfqStatus[]`.
