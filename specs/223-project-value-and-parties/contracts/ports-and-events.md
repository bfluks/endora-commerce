# Ports, events and jobs: 223

## 1. Consumed

| From | What | When its owner is off |
| --- | --- | --- |
| `orders` | `orderReadPort.findByIds`, `findById`; `order.created.v1`, `order.status_changed.v1` | cannot be off |
| `quote_requests` | `quoteRequestReadPort.findByIds`, `amountsOf`; `rfq.modified.v1`, `rfq.approved.v1`, `rfq.canceled.v1`, `rfq.expired.v1` | presence is asked first; computed values from quotes are unavailable |
| `settings` | the setting; `settings.value_changed` | cannot be off |

The existing `degrades-without` entry for `quoteRequestReadPort` in the projects manifest gains one
sentence on computed values in `whenAbsent` and `reason`. No new edge. The quote event names are string
constants of the projects module, since contracts publish none for three of them (research R-2).

**An event payload is a hint, never data**: a subscriber takes the record's id from it and reads
everything else through a port.

## 2. Published, additive

| Contract | Change |
| --- | --- |
| `ProjectRecord.valueAmount`, `valueCurrency` | become the value in effect **for the caller**; unchanged while the setting is off |
| `ProjectRecord.valueBasis?` | as in admin-api.md §3, while the setting is on |
| `ProjectClosedEvent`, `ProjectCloseHookData` | `lossReasonCodes?`, `winReasonCodes?`; `lossReasonCode` stays the first |
| `ProjectCloseInput` | gains the optional plural ids, as it derives from the close body |
| `ProjectCommandPort.setOrganizations` | unchanged; keeps the roles of Organizations that stay |
| `ProjectCommandPort.update` | unchanged; `value` alone never overrides |

`changedFields` in hook data may name `valueOverride`. No event announces a new computed value: nobody
asked for one, and it would carry an amount the receiver may not be allowed to read.

## 3. Commands added

| Action | Audited | Note |
| --- | --- | --- |
| `projects.organization_role.*`, `projects.win_reason.*` | yes | the dictionary's five writes |
| `projects.project.organization_role_set` | yes | one per changed Organization, child of `organizations_set` |
| `projects.project.value_due` | no (`skipAudit`) | raises `value_revision` |
| `projects.project.value_computed` | no (`skipAudit`) | stores a batch of figures |

## 4. Jobs

| Queue | Job | Rules |
| --- | --- | --- |
| `projects-order-join` | one per order, job id = order id | 8 attempts, exponential from 5 s; completed jobs kept 24 h, so a repeated event does nothing |
| `projects-value-sweep` | scheduler, every 20 s, no data | one pass at a time per process; the pass is safe if two processes overlap |

Both consumers are attached with `ctx.worker`, built only where `processRunsWorkers` is true, and closed
in `onClose`. Presence is asked before any read and before any scope. Each failed attempt is logged with
the full error, the project or order id and the attempt.

### Outcomes of the order join

| Outcome | Then |
| --- | --- |
| `linked` | audited as `link_add` by the system, `joinedFrom: 'quote_request'` |
| `no-source`, `no-project` | done |
| `already-linked`, `organization-mismatch` | done, one `info` line |
| order not readable yet, project frozen by a merge, database error | thrown, retried |
