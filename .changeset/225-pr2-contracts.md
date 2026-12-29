---
"@endora-commerce/contracts": minor
---

Customer change requests on a quote (`specs/225-quote-decline-reasons/`). Every added field is optional, so earlier answers still parse:

- `requestQuoteChangeSchema` (`{ expectedRevisionNumber, comment }`, strict; the comment trimmed, 1–2000) and `QUOTE_CHANGE_REQUEST_COMMENT_MAX`.
- `quoteRequestSchema` carries optional `beingChanged` and `changeRequest` (`quoteChangeRequestSchema`: `{ comment, requestedAt, requestedBy? }`, `null` unless being changed); `quoteRequestSummarySchema` carries optional `beingChanged`.
- `QuoteRequestRecord` gains optional `beingChanged` and `changeRequestNumber`.
- `RfqEventType` gains `change-requested` and `QuoteRequestHistoryEntryKind` gains `change_requested`. Both are now marked `@extensible`: a reader shows an unknown value as it stands, and later releases may add more.
- In-process events `RFQ_CHANGE_REQUESTED_EVENT` (`rfq.change_requested.v1`) and `RFQ_CHANGE_ANSWERED_EVENT` (`rfq.change_answered.v1`) with their payload schemas. Neither carries the comment; neither is offered to webhooks.
- Error codes `RFQ_NO_OFFER_TO_CHANGE`, `RFQ_CHANGE_ALREADY_REQUESTED` and `RFQ_BEING_CHANGED`.
