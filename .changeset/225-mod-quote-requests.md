---
"@endora-commerce/mod-quote-requests": minor
---

Decline reasons for quotes (spec 225), backend. Nothing changes for anyone in this release: the list of reasons ships empty and no screen or API can add to it yet, so no reason is offered or required.

- A customer's decline (`POST /api/v1/quote-requests/:id/reject-revision`), an operator's cancel (`POST /api/v1/admin/quote-requests/:id/cancel`) and `quoteRequestCommandPort.cancel` accept an optional `reasonCode`. A named reason that does not exist or is archived is refused with `422 RFQ_DECLINE_REASON_UNAVAILABLE`, after the quote's own `404` and `409` refusals.
- New routes `GET /api/v1/admin/quote-requests/decline-reasons` (`rfqs:read` or `rfqs:handle`) and `GET /api/v1/quote-requests/decline-reasons` (signed-in customers).
- Replies of a `Canceled` quote carry `declineReason` and `canceledBy`; history entries of a decline or cancel carry `declineReason`. The admin history shows the reason above the comment.
- `rfq.canceled.v1` carries `reasonCode` (`null` for none) beside `reason`, the comment.
- **Behaviour change of `quoteRequestReadPort`**: `canceledBy` is read from the new column `quote_requests.canceled_by`. For a quote closed before it, it is read from the latest `canceled` history entry, and an entry that names nobody now gives `null` where it used to give `admin`.
- The `reason` variable of the *offer rejected* and *quote cancelled* e-mails holds the reason's name, in the recipient's language, then the comment.
- The audit entries of `quote_request.cancel` and `quote_request.respond_to_revision` name the reason's code (`declineReasonCode`) when one was named; a decline's entry now also records `hasReason`, whether a comment was given.

**Upgrade note.** The migration adds the empty table `quote_decline_reasons` and the columns `quote_requests.decline_reason_id` and `quote_requests.canceled_by`, and fills `canceled_by` for closed quotes from their history. It is additive and needs no stop; on a busy table it fails after 3 seconds, changes nothing, and can be run again. A process of the previous release that runs after the migration (a rolling deploy, a code rollback) closes quotes without `canceled_by`. Once only this release runs, run this statement; it changes only the rows that need it and is safe to run again:

```sql
update quote_requests q set canceled_by = c.closer
from (
  select distinct on (e.quote_request_id) e.quote_request_id,
    case when e.payload->>'canceledBy' in ('customer', 'admin') then e.payload->>'canceledBy'
         when e.actor_admin_user_id is not null then 'admin'
         when e.actor_customer_account_id is not null then 'customer' end as closer
  from quote_request_events e join quote_requests x on x.id = e.quote_request_id
  where e.event_type = 'canceled' and x.status = 'Canceled' and x.canceled_by is null
  order by e.quote_request_id, e.created_at desc, e.id desc
) c
where q.id = c.quote_request_id and c.closer is not null and q.canceled_by is null and q.status = 'Canceled';
```
