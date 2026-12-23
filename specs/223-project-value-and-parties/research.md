# Research: Project value from quotes and orders, Organization roles, close reasons

**Feature**: [spec.md](./spec.md) · **Measured against**: `origin/master` `ecac54ebae`, by reading the
code. Nothing was built or run. Every decision is *decision → rationale → rejected*.

Shorthand: `P/` = `packages/modules/projects/src/backend/`, `CT/` = `packages/contracts/src/`,
`ORD/` = `packages/modules/orders/src/backend/`, `QR/` = `packages/modules/quote_requests/src/backend/`,
`CF/` = `packages/modules/custom_fields/src/backend/`, `CRM/` = `packages/modules/crm/src/backend/`.

## R-1 — Stored, with a live read on the project's screen

**Decision.** `projects` stores the computed figure (amount, currency, source, agreement). The list,
sorting, analytics and `projectReadPort` read it through **one** SQL expression, the *value in
effect*. The project's screen computes live from its links and shows that.

**Why.**

- The list sorts in SQL over `p."value_amount"` with a keyset cursor
  (`P/services/project-read-service.ts:70`), and analytics sums, averages and ranks in SQL
  (`P/services/analytics-service.ts`, `losses`, `value`, `topOpen`). The amounts belong to two other
  modules and are reachable only through `orderReadPort` and `quoteRequestReadPort` (Constitution I),
  so SQL cannot compute them.
- CRM made the same choice for an opportunity (`CRM/services/opportunity-value-service.ts`: a stored
  `computed_value`, and a live figure on read).

**Rejected.** *Computing at read time everywhere*: the list would load every visible project's
records to sort one page. *A database view over `orders` and `quote_requests`*: a cross-module table
read. *Writing the computed amount into `value_amount`*: breaks FR-004.

### The value in effect, and why it cannot leak (FR-010, FR-014)

One pure rule in `P/domain/value-in-effect.ts` and its SQL twin in the same file, held equal by one
table-driven test, the way `P/domain/visibility-rule.ts` and `visibleProjectSqlFor` are. Input: the
setting, whether the project is overridden, the stored figure and its source, and two booleans of the
**reader**: *orders readable* (`orders:read`) and *quotes readable* (`rfqs:handle` **and** Quote
Requests present). Both exist in `P/services/owner-read-permissions.ts`.

| Setting | Override | Source | Reader may read it | Amount |
| --- | --- | --- | --- | --- |
| off | any | any | any | manual |
| on | yes | any | any | manual |
| on | no | none | any | none |
| on | no | orders / quote | yes | computed |
| on | no | orders / quote | no | **`NULL`**, state *unavailable* |

Because the expression itself answers `NULL`, every consumer inherits the rule:

- **Sort and cursor**: `sort_key` is the expression, so unavailable projects sort with the empties,
  last in both directions. A forged cursor compares against `NULL` and learns nothing.
- **Every other reader of the amount** (searched by column name) uses the **manual** value and stays as it
  is: `project-service.ts`, `history-service.ts`, the merge rules and finalize Command, the value-change
  entity, and the *New project* and history screens. No event, hook or e-mail carries an amount.
- **Analytics**: sums, averages and the ranking skip them; a second count separates *unavailable* from
  *no value* (FR-015).
- **Summaries**: `#summaries` serves the list, global search, the record panels, the Organization's
  *Projects* section and the top-open figure, so it is changed once.
- **`projectReadPort`**: `P/services/project-read-port.ts:175` hands out raw `value_amount` today; it
  must answer the value in effect for the caller. The system actor passes both checks.
- **Filters and export**: `ProjectListQuerySchema` (`CT/projects.ts:220`) has no value filter, and
  `import_export` does not know projects. Neither needs work.
- **History**: the computed amount is never written to an audit state or to `project_value_changes`.

The computed columns are **not** added to `VISIBLE_PROJECT_COLUMNS` (`P/services/project-access.ts`),
so no existing consumer can pass them on by spreading a row. `P/project-access-seam.test.ts` gains one
assertion that only the value files name them.

**Limit.** The check is by *kind* of record, as FR-014 says. If quotes become readable record by
record, this rule must be revisited.

## R-2 — What triggers a recalculation

**Decision.** A counter on the project says that its figure may be out of date; a sweep recomputes
what is marked. `value_revision` (starts at 1) is raised by anything that may change the figure;
`computed_revision` (starts at 0) is the revision the stored figure was computed at. A project is
**due** while the two differ.

| Change | What raises `value_revision` |
| --- | --- |
| A link or unlink, by hand, by a module or by the order join | `link_add` / `link_remove`, in the same transaction |
| A project merge that moves links | `P/commands/project-merge-reassign.command.ts`, same transaction. It moves links in SQL and announces nothing, so an event cannot cover it |
| An order's status | subscriber on `order.status_changed.v1` |
| A quote modified by an operator, approved, canceled, expired | subscriber on `rfq.modified.v1`, `rfq.approved.v1`, `rfq.canceled.v1`, `rfq.expired.v1` |
| A customer's edit of a pending quote (announced by nothing) | the project's screen: a live figure that differs from the stored one raises it. The hourly check finds it otherwise |
| A quote becoming *Completed* (announced by nothing) | nothing is needed, see below |
| The setting turned on | subscriber on `settings.value_changed`: one statement raises it for every project |
| Projects or Quote Requests switched back on | the hourly check, and the *awaiting* rows (R-4) |

**Three quote events have no contract constant.** Contracts name *created*, *expired*, *shared*,
*parties_changed*, *assigned*, *resubmitted* and *created_by_admin* (`CT/quote-requests.ts:1294,2015-2127`).
`rfq.approved.v1`, `rfq.canceled.v1` and `rfq.modified.v1` are string literals at their emitters (`QR/services/rfq-service.ts:1194,1200`,
`QR/commands/quote-request-admin-commands.ts:298,361,535`). CRM already subscribes with a private
list (`CRM/index.ts:1810`). Projects does the same: `quote_requests` is **not** touched.
*Rejected*: adding the constants now, since other open branches edit that module and its contract file.

**Resubmitted** makes a **new** request from an ended one (`QR/commands/quote-request-buyer-commands.ts:179`),
which changes a project only once it is linked, and a link raises the counter. No subscription is needed.

**Completed.** `QR/services/order-completion-reactor.ts` flips the status, sets `convertedOrderId` and
appends history; it changes no line. Under FR-005 a *Completed* quote is neither canceled nor expired,
so it keeps counting at the same amount until the order joins, and the join is a link.
One exception: the reactor can complete a quote that was canceled or expired between placement and
the reaction. The hourly check and the next open cover it.

**Concurrency.** The records are read **outside** the writing transaction, because a port call inside
it would take a second connection (CRM's reason). The write is

```sql
update "projects" set computed_…, "computed_revision" = :read, "computed_at" = now()
 where "id" = :id and "computed_revision" <= :read
```

A change after the read has raised `value_revision` past `:read`, so the project stays due and is
computed again. An older result never overwrites a newer one. No row lock is held while reading.

**The write is bookkeeping**: a Command with `skipAudit`; it moves neither `version`,
`configuration_version` nor `updated_at`, and skips merged projects. An editor's save is therefore
never refused because a quote changed.

**Rejected.** *One queue job per change with the project as job id* (CRM's `recalculate-one`): a change
that arrives while the job runs is dropped as a duplicate, which CRM repairs by looking again up to
three times. A counter in the row has no such window, survives a flushed Redis, and needs no producer.
*Recomputing inside the subscriber*: the bus awaits subscribers in turn.

**Cost with the feature off.** Every subscriber asks the setting first, then one `exists` over
`project_links` outside any scope (`P/services/scheduled-work-probe.ts`), before entering the system
scope. A shop that does not use automatic values writes no escape-hatch record.

## R-3 — An order placed from a linked quote joins the project (FR-018)

**Finding: not every path carries the quote's reference.**

| Path | Reference on the order | Evidence |
| --- | --- | --- |
| Customer converts the quote, then checks out | yes, when vouched | the basket is marked at `QR/services/rfq-service.ts:1448`; `ORD/services/order-service.ts:2264` judges it and `:2726` writes it |
| The same basket after purchase approval | yes: the approval keeps the basket and its mark, and that basket is then placed as in the row above | `packages/modules/carts/src/backend/services/cart-approval-service.ts:221,241` read the mark from the basket under approval |
| A **second** order from the same quote | **no** | `ORD/domain/quote-request-source.ts`, `already-ordered`: one request, one order |
| Every agreed line removed or repriced in the basket | **no** | same file, `no-agreed-line` |
| Quote canceled, expired, or of another Organization at placement | **no** | same file, `not-convertible`, `other-organization` |
| An administrator creates an order | **no**, and the form cannot name a quote | `ORD/services/order-creation-admin-service.ts` places from its own working basket; `origin` is announced, not stored (`CT/orders.ts:1015`) |
| Order through the API, reorder, one-click order | **no** | none marks its basket |

There is **no** administrator conversion of a quote today: `convert-to-order` is customer-only
(`QR/services/rfq-admin-service.ts:873`). So every order the platform itself treats as *placed from a
quote* carries the reference, except the second one. **Nothing has to change in `orders`, `carts` or
`quote_requests`.** The orders of the "no" rows are linked by hand. Covering administrator orders
would mean storing a source on them in `orders`; that is a separate feature (question OQ-1 in plan.md).

**Decision.** Subscribe to `order.created.v1`. If any project has a linked quote (one `exists`), queue
a job named by the order's id. The job reads the order, asks `LinkService.holderOf('quote_request', …)`
and calls `LinkService.link` in the system scope.

- **Never delays or fails the order**: the event is emitted after the commit
  (`order-service.ts:3307`), and the subscriber only queues. A queue failure is logged in full and
  swallowed.
- **Retries** (8 attempts, exponential from 5 s) cover an order not readable yet and a project frozen by
  a running merge. After a merge `holderOf` answers the survivor.
- **Final answers, logged at `info`**: the Organization is not on the project, the record is already
  linked. Both come from the existing checks of `P/services/link-service.ts`.
- **Once**: completed jobs are kept a day, so a repeated event is the same job. No sweep re-links
  orders, so one unlinked by hand does not come back.
- **History**: `history-service.ts` serves `action`, `before` and `after`, not the caller's source. So
  the link's audited state gains the key `joinedFrom: 'quote_request'` (a code, no quote id), added to
  `PROJECTS_AUDIT_KEYS`, and the history words it.

**Rejected.** *Retrying in the process* as the completion reactor does: a restart loses the join, and
nothing else would make it. *Linking inside the placement*: Projects can be off and must never fail an
order.

## R-4 — Turning the setting on for a shop with many projects (FR-013)

**Decision.** One BullMQ Job Scheduler, `projects-value-sweep`, every 20 seconds, on the model of
`P/workers/stage-alert-worker.ts`. A tick asks one question outside any scope and enters the system
scope only when there is work. It takes batches of 200 until none is left or 50 batches are done:

1. projects that are **due** (R-2), those computed before first;
2. while Quote Requests is present, projects **awaiting** it: source *quote* without an amount;
3. projects last checked more than an hour ago.

Each batch reads its links in one statement, its orders with one `findByIds`, its quotes with one
`findByIds` and one `amountsOf`.

- **Backfill**: column defaults (1 and 0) make every existing project due. No data migration runs, and
  nothing is computed until the setting is on.
- **Idempotent**: running it twice writes the same figures. A crash loses at most a batch, still due.
- **Cost**: 10 000 projects are 50 batches at start, then about 50 batches an hour for the check.
  This is an estimate, not a measurement.
- **Back from off**: `ctx.subscribe` does not run while the module is off and nothing is replayed. The
  hourly check catches up without relying on any activation event. The projects of Quote Requests
  that lost their figure are recomputed on the first tick after it returns.
- **A failing project** is logged in full with its id, left due, and its `computed_at` is moved so it
  does not head every batch.

**While Quote Requests is off**: orders still compute. A project with linked quotes and no counting
order is stored as *awaiting*, and reads as unavailable to everybody, as the spec asks.

**Rejected.** *A one-off "recalculate all" job*: a second mechanism beside the sweep, and it does not
cover a module switched back on. *Computing while the setting is off*: work nobody asked for.

## R-5 — The computation rule (FR-001 – FR-009)

Pure function `computeProjectValue` in `P/domain/computed-value.ts`; amounts are decimal strings added
as `bigint` hundredths.

- **Orders**: every linked order whose `status` is not `ORDER_STATUS_CANCELLED` (`CT/orders.ts:1327`).
  The amount is `OrderRecord.subtotal`: the sum of line nets before the discount, delivery and
  surcharge (`ORD/services/order-money.ts:58-68`: `subtotal: vat.net` over the lines alone; those three are
  added to the total only), which is FR-008.
- **Currency**: that of the earliest `placedAt`. Orders in another currency are returned as left out.
- **Quotes**: latest `createdAt` among those neither *Canceled* nor *Expired*, else among all; quotes
  whose published `amount` is `null` are removed first (FR-006). `agreement` is carried as published.
- **Same moment**: the lower number is earlier. Numbers carry per-channel prefixes and suffixes, so
  they are compared by code with digit runs as numbers (`Intl.Collator('en', { numeric: true })`), then
  by id.
- **A linked record its owner no longer answers** does not count.

*Rejected*: reusing CRM's `value-calculation.ts`. It adds orders and quotes and uses gross, and a module
may not import another's internals. A shared package for ten lines of addition is not justified.

## R-6 — Override (FR-019 – FR-025)

**Decision.** One column, `value_overridden`, beside the manual `value_amount` / `value_currency`. It
is written by `projects.project.create` and `projects.project.update` through an optional
`valueOverride` boolean, under the existing `version`.

- **Database rule**: `check (not value_overridden or value_amount is not null)`. Clearing the value ends
  the override in the same write, whether the setting is on or off.
- **`value` alone** changes the manual value only (FR-023). `valueOverride: true` needs an amount in the
  request or stored, else `422 PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT`.
- **While the setting is off** a request naming `valueOverride`, either way, answers
  `422 PROJECT_AUTOMATIC_VALUES_OFF`. FR-023 refuses setting one; refusing to end one too keeps FR-024
  simple (nothing about overrides changes while off).
- **History**: `updateProject` skips the audit when nothing changed. An override set with the amount
  already stored changes no amount, so the change of `value_overridden` alone must write the entry, with
  the manual value before and after in `project_value_changes`.
- **Undo**: the module has no undo for project writes (no Command under `P/` declares one). Returning to
  automatic is the way back. No undo is added.
- **Merge**: `project-merge-finalize.command.ts` keeps the survivor's `value_overridden`; an empty chosen
  value ends it. `project-merge-rules.ts` keeps reading the **manual** value; the preview says whether
  it is in effect.

*Rejected*: a mode column with three values. *Automatic* and *overridden* are the only states; whether
they apply is the setting's.

## R-7 — Organization roles (FR-026 – FR-035)

**Decision.** A dictionary `project_organization_roles` in the shape of `project_roles`, run by the
existing `DictionaryService` with one more definition, and a nullable `role_id` on
`project_organizations` with `on delete restrict`.

- **At most one role** follows from the primary key (project, Organization).
- **The composite foreign key** from `project_links` (`20261026T231555_projects_link_organization.ts`)
  refers to the primary key only; a new column does not touch it.
- **No advisory lock**: `role-locks.ts` exists because `responsible_role_ids` is an array without a
  foreign key. `role_id` has one, so a delete racing a write is refused by the database; the service maps
  that to `409 PROJECT_DICTIONARY_ENTRY_IN_USE`.
- **Writing**: `PUT /projects/:id/organizations` and `POST /projects` take an optional `roles` list beside
  `organizationIds`. An Organization not named in `roles` keeps its role (FR-033); `null` clears it.
  Protected by `configurationVersion`, as the set is today. `projectCommandPort.setOrganizations` stays
  as it is and so keeps roles.
- **An archived role** is accepted only where that Organization already holds it on that project, else
  `422 PROJECT_ORGANIZATION_ROLE_INVALID`.
- **History keeps the name of the time**: audit entries hold ids and codes only
  (`specs/conventions/audit-state.md`), and `ProjectHistory.tsx` names ids from live dictionaries, so a
  renamed role would rewrite history. The role's names go to `project_value_changes` in the same
  Command, as a Stage's name does (`ProjectValueState.name`).
- **Project merge**: the structure step inserts missing Organizations with their role, then a second
  statement fills the survivor's empty roles from the duplicate. The present step counts only missing
  rows, so without the second statement *row there, role missing* would be passed over.
- **Organization merge**: `on conflict … do update set role_id = coalesce(existing, incoming)`.

*Rejected*: *`organizations: [{ id, roleId }]` in place of `organizationIds`*: breaks every client.
*A custom field*: a role belongs to the pair, and custom fields hang on a record.

## R-8 — Several close reasons (FR-036 – FR-042)

**Decision.** Keep `projects.loss_reason_id` as the **first** reason in list order. Add a win-reason
dictionary and two join tables, `project_close_loss_reasons` and `project_close_win_reasons`.

- **Contract**: the lost body makes `lossReasonId` optional and adds optional `lossReasonIds`; the
  completed body adds optional `winReasonIds`. Accepting more is compatible. Answers add `lossReasons`
  and `winReasons`; `lossReason` stays and is the first chosen by dictionary `position`, which is fixed
  at creation.
- **No refinement on the schema**: `P/services/project-command-port.ts` takes
  `CloseProjectBodySchema.options` and calls `.omit` on them, which a refined schema refuses. "At least
  one" is checked in the service and answers the same `400 VALIDATION_FAILED` at `lossReasonId` as today.
- **Existing rows need no data migration.** Every read takes the join table **union**
  `projects.loss_reason_id`. That keeps old rows, rows closed by the old version during a rolling
  deployment, and rows written by raw SQL (`packages/demo-composition/src/projects.ts:637`, test and
  perf seeds) correct without touching them.
- **The check** `(state = 'lost') = (loss_reason_id is not null)` stays, so the database still requires a
  reason.
- **Analytics**: `byReason` counts over the union; the divisor stays the number of lost projects.
- **"In use"** asks both the column and the join table.
- **Events**: `lossReasonCode` stays; `lossReasonCodes` and `winReasonCodes` are added to the event, the
  hook data and the audit state.
- **Win reason required** only while one is active: read inside the closing transaction,
  `422 PROJECT_WIN_REASON_REQUIRED`.

*Rejected*: *an `outcome` column on `project_loss_reasons`*: its unique codes and names, its routes and
every raw read would need a filter, and one forgotten filter offers win reasons as loss reasons.
*An array column*: no foreign key, so "in use" would need locks. *Dropping `loss_reason_id`*: loses the
check and makes the way back lossy.

## R-9 — A text field marked as a web address (FR-044 – FR-046)

**Decision.** A boolean column `web_address` on `custom_field_definitions`, `webAddress` in the
contract, on the pattern of `list_filter` (`20261019T103522_custom_fields_definition_list_filter.ts`).

- **Not a new value type**: `customFieldValueTypeSchema` is a closed set that consumers switch over, and a
  type cannot change once values exist, so an existing text field could never be marked.
- **Not a flag in `config`**: the module stores `config` and by rule never reads it.
- **Additive**: optional on create and on update, always present in answers, as `listFilter` was. On the
  update schema it is declared again **without** a default; `.partial()` would keep one and reset the mark
  on every patch.
- **Only for `text`**; for another type it is refused (`400 VALIDATION_FAILED`). Not offered for entity
  types whose definitions another module manages.

*Rejected validators*: the platform's `url` field format is matched only in the admin kit, so the server could
not use it. Contracts already hold three address expressions (`CT/forms-logic.ts:342`,
`CT/document-values.ts:168`, and `httpUrlSchema` in `CT/product-scoped-values.ts:81`). The new
function takes the strict one of `product-scoped-values.ts`, which refuses a user name and a backslash, by
sharing that expression inside the package; the other two are not touched.

**Validation.** One function in contracts, `webAddressHref(value): string | null`: a whole `http` or
`https` address, no user name or password, no whitespace or backslash, at most 2 048 characters. Used on
write **and** again before rendering, so a value stored earlier can never become a `javascript:` link.

- `validateAndMerge` (`CF/services/custom-field-value.service.ts`) runs `coerce` over **every**
  definition, stored values included. Checking addresses there would let one old value block every later
  save of the record. So the check applies only to keys **in the patch** whose value differs from the
  stored one.
- It also applies to the two buyer paths (`judgeBuyerValue`; an unchanged buyer value is left alone) and
  to carried values: a carried value that is not an address is skipped, as an incompatible one is today.
- The refusal reuses the code `wrong_type`; the set of codes is closed and `BUYER_MESSAGES` is a record
  over it. The admin panel words the refusal itself in English and Polish.

**Where values are drawn.**

| Place | After this feature |
| --- | --- |
| `packages/admin-kit/…/CustomFieldValuesPanel.tsx`, read and edit (projects, orders, quotes, customers, organizations, opportunities, tasks) | link; beside the input while the stored value is an address |
| `packages/modules/projects/src/admin/components/ProjectCustomFields.tsx`, reader's list | link |
| `formatReadValue` in note threads, `ProjectHistory`, CRM cards and lists, quote PDF data | plain text, unchanged |
| Storefront company page (`customFieldDisplayValue`), customer and API answers | stored text, unchanged (FR-045) |

The link uses `target="_blank"` and `rel="noopener noreferrer nofollow"`, as `ReferenceText.tsx:186`.
The shared panel gives the link to quotes without a change in `quote_requests`.

## R-10 — Delivery in six pull requests

See plan.md § *Delivery*. The parts are separable, but A, B and C edit the same shared files
(`CT/projects.ts`, `P/index.ts`, the manifest, both i18n bundles, the OpenAPI baseline, the module page),
so at most two project streams run at once.

## Where the spec and the code disagree

| # | Finding | Handling |
| --- | --- | --- |
| S-1 | FR-018 says "an order placed from a quote". The platform names a quote only on the **first** order placed from it, and never on an administrator's or an API order (R-3) | Planned as the platform knows it; the rest is linked by hand. OQ-1 |
| S-2 | FR-013 gives no time limit. After a module comes back, changes made meanwhile can take up to an hour to reach the list; the project's own screen is right at once | OQ-2 |
| S-3 | "The one with the lower number counts as earlier": numbers have prefixes per sales channel | Defined in R-5 |
| S-4 | FR-023 refuses *setting* an override while the setting is off and is silent on *ending* one | Both refused (R-6) |
| S-5 | "Past history entries keep the name they were recorded under" is not how the history names ids today | Names are stored for roles (R-7). Close reasons keep today's behaviour: the history names their code from the live dictionary |
| S-6 | A quote's parties can change after it is linked, so its Organization may no longer be on the project. The spec is silent | It keeps counting while linked |
| S-7 | A linked **opportunity** shows its own value to a holder of `crm:read`, and that value can come from a quote | Existing behaviour of 163; not changed. SC-003 is read without it |
