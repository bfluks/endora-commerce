---
"@endora-commerce/contracts": minor
---

Quote decline reasons (`specs/225-quote-decline-reasons/`). New, and every added field is optional, so earlier answers still parse:

- `quoteDeclineReasonCodeSchema` (`^[a-z0-9_]{1,64}$`) and `QUOTE_DECLINE_REASON_CODE_PATTERN`; `QUOTE_DECLINE_REASON_NAME_MAX` (120).
- `createQuoteDeclineReasonSchema`, `updateQuoteDeclineReasonSchema`, `quoteDeclineReasonSchema`, `adminQuoteDeclineReasonListQuerySchema`, `adminQuoteDeclineReasonListResponseSchema`, `quoteDeclineReasonRefSchema` (`{ code, name }`), `customerQuoteDeclineReasonListResponseSchema`, `quoteCanceledBySchema`, and the type `QuoteDeclineReasonRecord`.
- `rejectRevisionSchema` and `adminCancelQuoteRequestSchema` take an optional `reasonCode`. `reason` keeps its meaning: the comment.
- `quoteRequestSchema` and `quoteRequestSummarySchema` carry optional `declineReason` (`{ code, name } | null`) and `canceledBy` (`'customer' | 'admin' | null`), present only while the quote is `Canceled`.
- `quoteRequestHistoryEntrySchema` carries an optional `declineReason` on a decline or cancel entry.
- `QuoteRequestRecord` gains optional `declineReason` (`QuoteDeclineReasonRecord | null`). The comment of `canceledBy` now says that `null` also means a closer that is not recorded.
- `QuoteRequestCommandPort.cancel` takes an optional `reasonCode` in its input.
- Error codes `RFQ_DECLINE_REASON_REQUIRED`, `RFQ_DECLINE_REASON_UNAVAILABLE`, `RFQ_DECLINE_REASON_NOT_FOUND`, `RFQ_DECLINE_REASON_NAME_TAKEN`, `RFQ_DECLINE_REASON_IN_USE`.
