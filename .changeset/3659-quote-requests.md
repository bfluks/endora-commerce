---
"@endora-commerce/mod-quote-requests": minor
---

The status filter of the admin quote request list offers the names the rows show, *Not shared* and *Awaiting customer* included, and choosing one lists exactly the rows with that name (#3659). `GET /api/v1/admin/quote-requests` takes `status=unshared` and `status=awaiting_customer`.

**Behaviour change:** `status=Pending` now lists only the requests shown as *Pending*, which wait for the operator. Those waiting for the customer are under `awaiting_customer`; send `status=Pending,awaiting_customer` for both. The *Pending quotes* tile on the home screen and saved views that filter on *Pending* narrow the same way.

*Created from admin* is no longer offered, but an address, a saved view or an API call with `status=Created from admin` keeps listing the same quotes. The *Sharing* filter stays under *More filters*: unlike the status *Not shared*, it also finds closed quotes that were never shared.
