---
'@endora-commerce/mod-crm': minor
---

`POST /api/v1/admin/crm/opportunities/bulk/assign` assigns up to 200 opportunities to one person in one request, under `crm:write` as a single assignment is, with the body and answer of the quotes' bulk action (`recordSelectionAssignRequestSchema`, `reassignmentResultSchema`). Each opportunity of its own is one `crm.opportunity.assign` entry carrying the action's `operationId`, and sends the assignment event as before. One the person already holds is `unchanged` and writes nothing; one held by somebody other than the person shown is `skipped` as `no_longer_held`; one whose customer the person cannot reach is `recipient_no_customer_access`; a hidden, deleted or unknown id is `not_available`. An inactive, removed or unknown recipient is refused with `422 CRM_ASSIGNEE_INVALID` before anything is written.

In quote-led mode an opportunity that follows a quote is moved by writing only its quote, through `quoteRequestCommandPort.reassign`, and only for an actor holding `rfqs:handle`; it is answered `moved` with `follows: true`, and the opportunity follows by the quote's event with the follow's own history entry. Without that permission, for a quote the actor cannot see, and with `quote_requests` off, it is `skipped` as `follows_quote_not_changeable`, the same in each case and naming no quote. A recipient who may not take quotes is `recipient_no_record_access` on a quote the actor sees. Opportunities of their own still move with `quote_requests` off.

The recipient and each person replaced get one bell entry (`crm.opportunity.bulk_assigned`) for the whole action and none per opportunity; nobody inactive, removed or acting is told, and nobody while `admin_notifications` is off. The single assign route and its bell entry are unchanged.

An opportunity's change history now names both people of an assignment for its reader, also somebody the screen shows nowhere else, and marks an assignment made in a bulk change.

After upgrading: assignments in an opportunity's history, earlier ones included, name the person who held it and the person who holds it now instead of "Another administrator" whenever the screen did not already show that person.
