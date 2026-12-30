---
"@endora-commerce/mod-quote-requests": minor
---

Customer change requests on a quote (`specs/225-quote-decline-reasons/`), backend. API clients can use the route below; the storefront's *Ask for a change*, and what it shows on a quote being changed (*Reject* without *Accept*, and the comment), are in the storefront part of `specs/225-quote-decline-reasons/`.

- New route `POST /api/v1/quote-requests/:id/request-change`, body `{ expectedRevisionNumber, comment }`, for whoever may accept or decline the offer. Limited to 30 a minute per caller and quote. Refusals in order: `404` for any quote the caller may not see; `409 RFQ_SUPERSEDED`; `409 RFQ_CHANGE_ALREADY_REQUESTED`; `409 RFQ_NO_OFFER_TO_CHANGE`; `409 VERSION_CONFLICT`. An offer past its validity date may still be asked about.
- **Behaviour change of `accept-revision`**: a quote being changed is refused with `409 RFQ_BEING_CHANGED`, after `404` and `RFQ_SUPERSEDED`, for quotes of either origin. Declining stays possible.
- A quote being changed has `awaitingCustomerRevisionAcceptance: false` and reads `beingChanged: true` in the admin and customer list and detail; the detail carries `changeRequest` (the admin one with its author). The history gains the entry kind `change_requested` and the event type `change-requested`, the comment in `note`.
- A revision ends the state, and so does a shared quote based on this one that keeps it open — only when the operator sharing it may see it; otherwise this quote is left untouched. Approval, cancel, decline, expiry, superseding and an order's completion end it by the status. **An operator's save with `If-Match` older than the change request is `409 VERSION_CONFLICT`; a save without `If-Match` is accepted and counts as the seller's answer.**
- Notifications as for a customer's decline: customer e-mail, centre and push, admin bell. New editable e-mail `quote_request_customer_change_requested` with the variable `comment`; the comment is in no bell, centre or push entry.
- `quoteRequestReadPort` records carry `beingChanged` and `changeRequestNumber`. New in-process events `rfq.change_requested.v1` and `rfq.change_answered.v1`; no payload holds the comment. New audited Commands `quote_request.request_change` and `quote_request.end_change_request`.
- `quoteRequestCommandPort` records of a `Canceled` quote whose closer an earlier release left unrecorded now read it from the history, as the read port does.

**Upgrade note.** The migration adds `quote_requests.change_requested_at` and `quote_requests.change_request_number`, widens the event-type check of `quote_request_events`, and adds a partial index. Nothing is backfilled and no process needs to stop. From its first `alter table` to the commit of the migration batch it holds an `ACCESS EXCLUSIVE` lock on `quote_requests` and `quote_request_events`; the work under it is the index build, about 30 ms with 200 000 quotes. Its 3-second `lock_timeout` limits the wait for the locks: on a busy table it fails after 3 seconds, changes nothing, and can be run again. **If the code is rolled back, the previous release lets a customer accept a quote that is being changed**, and a revision it saves does not end the change request. Until you roll forward, the previous release's admin history shows each change request as an entry without a name and without its comment; the customer's detail still lists it under the event type `change-requested`. Once only this release runs again, run this statement; it changes only the rows that need it and is safe to run again:

```sql
update quote_requests set change_requested_at = null
where change_requested_at is not null and awaiting_customer_revision_acceptance
  and status in ('Pending', 'Created from admin');
```

Rolling back the migration is refused while a change request is stored.
