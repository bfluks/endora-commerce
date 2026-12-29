---
"@endora-commerce/mod-quote-requests": minor
---

Closed quotes: list filters and the decline report (`specs/225-quote-decline-reasons/`). Reads only; nothing changes for an existing client.

- `GET /api/v1/admin/quote-requests` takes `beingChanged=true`, `closedBy=customer|admin`, `declineReason=<code>`, `withoutDeclineReason=true`, `closedFrom` and `closedTo`. `closedBy` matches shared *Canceled* quotes whose closer is recorded, never a discarded draft; `declineReason` matches *Canceled* quotes only, archived reasons included, and an unknown code matches nothing; the period covers *Canceled*, *Expired* and *Superseded* by the day they closed. Bad combinations answer `400 VALIDATION_FAILED`.
- New route `GET /api/v1/admin/quote-requests/decline-report?from&to` for `rfqs:read` or `rfqs:handle`: shared *Canceled* quotes of the period by reason and closer, with shares, the quotes whose closer is not recorded counted in the total only. It applies the reader's Organization reach and `quote_requests.visibility`; a reader who reaches no Organization gets zeros.
- Days are counted in `analytics.reporting_time_zone`, or in UTC while `analytics` is off: a new optional (`degrades-without`) edge to `analytics`.
- Admin UI: four filters under *More filters*, kept in the address, as chips and in saved views; the *Declines by reason* screen at `/quote-requests/decline-report`, linked from the list's header, with the palette action `open-decline-report`.

**Upgrade note.** No migration. The quote list now writes its status, sharing, origin and scope filters to the address too, so a reload keeps them.
