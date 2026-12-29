---
"@endora-commerce/mod-quote-requests": minor
---

Customers answer an offer with a reason or a change request (spec 225).

- **Behaviour change of `POST /api/v1/quote-requests/:id/reject-revision`**: while the list of decline reasons has an active reason, a decline without `reasonCode` is refused with `422 RFQ_DECLINE_REASON_REQUIRED`. The refusal comes after `404` and the quote's own refusals (`RFQ_SUPERSEDED`, `RFQ_NOT_QUOTED`, `VERSION_CONFLICT`) and writes nothing. While the list is empty, or every reason is archived, a decline without a reason works as before. The operator's cancel and `quoteRequestCommandPort.cancel` do not require a reason.
- The storefront's quote page: *Reject* opens a window with the active reasons in list order and an optional comment; while reasons are offered, confirming without one sends nothing. A *required* or *unavailable* refusal reloads the reasons and keeps the comment. *Ask for a change* stands beside *Accept* while an offer awaits the answer, also past its validity date, with one required comment of up to 2000 characters.
- A quote being changed shows *Being changed* in the list and on its page in place of its status, says that the seller is preparing an answer, shows the comment, and offers *Reject* but not *Accept*. A cancelled quote says whether the customer's side or the seller closed it, the reason and the comment; when the closer is not recorded it says only that the quote was cancelled. The history shows a change request's comment and a decline's reason. Every sentence in English and Polish.

**Upgrade note.** Nothing to run. No installation can hold a decline reason until the screen that manages them is released, so nothing changes for anyone at upgrade. **From the moment the first reason is added, an API client or a shop's own storefront that declines a quote without `reasonCode` is refused with `422 RFQ_DECLINE_REASON_REQUIRED`**: read the active reasons from `GET /api/v1/quote-requests/decline-reasons` and send one. The storefront of this release keeps working against a backend of an earlier release: it then offers no *Ask for a change* and no reasons, and shows a closed quote's text as before.
