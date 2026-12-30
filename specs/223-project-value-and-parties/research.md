# Research: Project value from quotes and orders, Organization roles, close reasons

**Feature**: [spec.md](./spec.md) · **Measured against**: `origin/master` `ecac54ebae`, by reading the
code. Nothing was built or run. Every decision is *decision → rationale → rejected*. R-1, R-2 and R-5 were
measured again on 2026-12-28 against `abf51565ba`, after `quote_requests` gained a visibility setting
(`specs/222-quote-request-visibility/`), the status *Superseded* (`specs/219-quote-base-document/`) and `rfqs:read`.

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
table-driven test, the way `P/domain/visibility-rule.ts` and `visibleProjectSqlFor` are.

| Setting | Overridden with an amount | Source | The reader | Amount and currency |
| --- | --- | --- | --- | --- |
| off | any | any | any | manual |
| on | yes | any | any | manual |
| on | no | none | any | none |
| on | no | orders, quote | may read that kind and passes the check on read below | computed |
| on | no | orders, quote | anybody else | **both `NULL`**, state *unavailable* |

*May read that kind* is `orders:read`, or `rfqs:read` **or** `rfqs:handle` while Quote Requests is present: the
checks `orders` and `quoteRequests` of `P/services/owner-read-permissions.ts`. `linkQuoteRequests` there is for
linking only; no read of a value asks it.

**The check on read.** A project is visible only to an administrator who reaches **all** its Organizations
(`P/services/project-access.ts`, `visibleProjectSqlFor`). A record that still belongs to the Organization
it was linked for is therefore always within their reach. The stored figure can still come from a record the reader
may not see, in three ways only. All three are closed **on read**:

1. **Our own links changed** (unlink, then the Organization is removed; a merge). Every such write raises
   `value_revision` in its own transaction (R-2). A reader **of limited reach** gets the stored figure only while
   `computed_revision = value_revision`. Until the sweep has run, the value is unavailable to them: normally for
   seconds, longer during a first backfill, a stopped worker or a failing project.
2. **A quote was moved to another Organization** (`QR/commands/party-commands.ts:217`). That write is in another
   module's transaction.
3. **Quote Requests hides the quote.** While `quote_requests.visibility` is `own`, an administrator without
   `rfqs:see_all` sees only quotes they raised, are assigned to, or whose Organization they are assigned to
   (`QR/services/quote-visibility.ts`). This narrows an administrator of **full** reach too, and an assignment
   can change it at any moment.

**One question answers 2 and 3.** Before the statement runs, the quotes the stored figures come from
(`computed_quote_request_id`) are asked for in the reader's own scope: `quoteRequestReadPort.findByIds` applies the
tenant filter and the visibility rule, so a quote out of reach and a hidden one are both absent. One whose
Organization differs from the link's is dropped too. Only the ids that remain are handed to the expression, which
answers `NULL` for any other quote. There is no window: the check does not depend on an event, on the sweep, or on
Projects having been on. If the check cannot be made, the request fails; nothing is shown unchecked.

**Who is checked.**

| Reader | Setting `everyone` | Setting `own` |
| --- | --- | --- |
| System actor | nothing | nothing: the port does not narrow it |
| Administrator of limited reach | 1, 2 | 1, 2, 3 |
| Administrator of full reach, also one a system scope acts for (`withSystemScopeActingFor`) | **nothing** | 3 |

The setting is read as `crm` reads it (`CRM/domain/quote-visibility-setting.ts`): `settingsReadPort` with the code and
schema that contracts publish (`CT/quote-requests.ts:1703`), only while Quote Requests is present, and only for an
administrator of full reach who may read quotes. The read is cached by the platform, so under `everyone` nobody pays for a read
of quotes they did not pay for before. A setting that cannot be read, or holds an unknown value, fails the request.
Projects asks only **whether** the rule is on. **Which** quotes it hides is always the port's answer, so there is no
copy of the rule here to fall behind. For a reader of full reach, 1 is not needed: an older figure that comes from
orders, or from a quote they see, shows them nothing they may not see. They may get it until the sweep, which FR-011 allows.

The list by another sort, the summaries, the detail and the port check the ids of the rows they answer.
`sort=value` and the money figures of analytics check the quote-based projects the reader may see and the filters
select, in chunks of 1 000. One request asks about a quote once: a list sorted by value hands its answer on to the
summaries of the page.

**What the port lacks**, precisely: a way to ask *is this caller narrowed at all*, and one that answers only the ids of the
quotes the caller sees, without loading the records. The published setting replaces the first, except that a holder of
`rfqs:see_all` pays for a check that finds nothing. The second is a matter of speed only: `findByIds` loads the whole records
and the history entries of the canceled ones, and decides the caller's rule anew (setting, permission, assigned Organizations) on
each call, so 50 000 quotes mean 50 such calls. T052 measures it. **Nothing changes in `quote_requests`.**

**What stays visible, by the rule itself.** *Unavailable* says that the value comes from a record the reader does
not see, and *Linked records* already shows such a link as unavailable. A hidden quote that is **not** the one that counts
(older, ended, without a price) leaves the value as it is for everybody. So the reader can conclude that it does not
count, but learns no amount, currency or status.

**Orders: nothing similar.** `orders` has no such setting or permission. `Order` is `@OrgScoped()`
(`ORD/entities/order.entity.ts:35`), and `orderReadPort.findByIds` applies the tenant filter only
(`ORD/services/order-read-port.ts`). Between `ecac54ebae` and `abf51565ba` that file gained lines and fields, no
condition, and `packages/platform/src/tenancy` changed in a comment only. The one new refusal of an administrator,
in `orderCommandPort.place`, concerns placing. **Orders do not move** either: the only writer of an order's Organization is the merge of
two Organizations (`ORD/commands/order-merge-reassign.command.ts`), which the link follows. **Sales
channels do not narrow an administrator**: a tenant context carries Organizations only. If `orders` gets a rule of its own, a
stored sum has no single record to ask about, and this check must be extended first.

*Rejected*: *withholding the amount when the event arrives*: the event follows the commit, can be lost, and
is not received while Projects is off. *Writing into the project inside the quote's transaction*: needs a
change in `quote_requests`. *Checking every reader whatever the setting*: cost without a benefit.
*Passing over holders of `rfqs:see_all` here*: it would copy half of another module's rule, and would show too much if that
module ever changed who is exempt. *Withholding the value whenever any linked quote is hidden*: the list knows only the quote the figure comes from, so
the list and the project's screen would disagree.

**Every consumer inherits the rule**, because the expression itself answers `NULL`:

- **Used once per statement**: `cross join lateral (select … ) v` yields `amount`, `currency` and `state`. The
  list uses its sort expression four times (`P/services/project-read-service.ts`, `list`); with the lateral
  the parameters are bound once and every use names `v."amount"`.
- **Sort and cursor**: `sort_key` is `v."amount"`, so unavailable projects sort with the empties, last in both
  directions. A forged cursor compares against `NULL` and learns nothing.
- **Analytics**: sums, averages, the ranking and the grouping by currency skip them; a second count separates
  *unavailable* from *no value* (FR-015).
- **Every other reader of the amount** (searched by column name) uses the **manual** value and stays as it is:
  `project-service.ts`, `history-service.ts`, the merge rules and finalize Command, the value-change entity, and
  the *New project* and history screens. No event, hook or e-mail carries an amount.
- **Summaries**: `#summaries` serves the list, global search, the record panels, the Organization's *Projects*
  section and the top-open figure, so it is changed once.
- **`projectReadPort`** hands out raw `value_amount` today (`P/services/project-read-port.ts:175`) and must answer
  the value in effect **for the caller**. A caller in the system scope passes every check and so gets computed
  amounts; it must not hand them to a person without asking what that person may read. A caller under
  `withSystemScopeActingFor` is answered as that administrator. The two consumers, `crm` and `tasks`, do not use the value.
- **Filters and export**: `ProjectListQuerySchema` (`CT/projects.ts:220`) has no value filter, and
  `import_export` does not know projects.
- **History**: the computed amount is never written to an audit state or to `project_value_changes`.

The computed columns are **not** in `VISIBLE_PROJECT_COLUMNS`, so no consumer can pass them on by spreading a
row; `P/project-access-seam.test.ts` gains an assertion that only the value files name them.

### The project's own screen

Computed live from the project's links, with **no fallback to a stored figure** (FR-011). The figure is the project's own:
the same for every reader. What differs is whether it is answered to them.

A record a reader does not get is not always one that must not count. It can be:

| The record is | Seen by the reader | Counts |
| --- | --- | --- |
| gone | no | no |
| moved to another Organization (FR-007a) | only if they reach the new one | no |
| a quote hidden by `quote_requests.visibility` | no | **yes** |
| in a running merge of two Organizations, whose steps move records and links separately | not always, for a limited reach | **yes** |

Leaving out one of the last two would show a lower or an older figure. So the steps are:

1. **Orders first**, in the reader's scope; one that is not answered to a reader of limited reach goes through step 3 at once.
   If an order counts, orders decide, and no quote is read for the value: a hidden quote changes nothing in it.
2. **Quotes only if no order counts and a quote is linked**; without one there is no value, for anybody. If the reader may not
   read quotes, or Quote Requests is off, the value is unavailable and the quotes are not even read.
3. **Ask once more**, once per kind and in `withSystemScope`, for the records the owner did not answer. Orders: only for a
   reader of limited reach. Quotes: also for an administrator of full reach under `own`. Only if something was not
   answered; an ordinary open enters no system scope. What comes back is put to the same pure rule (R-5) beside the records
   read in the reader's scope. The rule leaves out what has moved and knows a merge
   (`mergeWriteRefusal('organization', id)`, asked about the record's Organization and the link's). A record not
   answered here either is gone. **`withSystemScope` wraps only the port's `findByIds` (and `amountsOf`).** The permission and setting
   checks, the rule, the verdict and the rendering of links run in the reader's scope: inside the system scope the actor is
   the system, and `createOwnerReadCheck` answers yes to everything.
4. **The verdict.** If a record the figure **comes from** was answered only in step 3, or the reader may not read its kind
   (orders decide and they lack `orders:read`), the value is *unavailable*: no amount, currency, source or agreement, and no left-out orders. Otherwise the figure is complete and is shown. This is
   the condition the list applies to `computed_quote_request_id`, so the two agree.

What step 3 reads (Organization, status, creation time, number, amount) goes into the rule and nowhere else: not into the
answer, a log line or an error. The platform writes an audit record each time the scope is entered; its reason is a fixed text
and names no record. An order that is left out for its currency is named only if step 1 answered it.

**Marking due.** The figure of the rule, never a reader's partial one, is compared with the stored one, and the project is
marked only if the value is available to the reader. So nothing is marked because of a hidden quote.

**Linked records use the same evaluation.** `counted` is set from the verdict: while the **computed** value is unavailable to the
reader, also on an overridden project, no link carries `counted` or `leftOut: 'currency'`. So an older quote the reader does
see is not shown as the one that counts, and during a merge an order they see does not tell that the withheld ones are in another currency. A hidden quote is
answered `available: false`, without `counted` or `leftOut`, exactly as a deleted one, also when orders count.

*Rejected*: *taking only the Organization's id in step 3* (the earlier version): it tells hidden from moved from gone, but not
whether the hidden quote is the one that counts, which needs its status, creation time and price. *Asking the stored
`computed_quote_request_id` instead*: it can be older than the links. *Reading everything in the system scope first*: opens and
audits a system scope at every open; `crm` asks second for the same reason (`#evaluate` in
`CRM/services/opportunity-value-service.ts`).
`hasFrozen()` would tell more cheaply whether a merge runs, but the platform does not export it
(`packages/platform/src/tenancy/index.ts`).

## R-2 — What triggers a recalculation

**Decision.** A counter on the project says that its figure may be out of date; a sweep recomputes what is
marked. `value_revision` (starts at 1) is raised by anything that may change the figure; `computed_revision`
(starts at 0) is the revision the stored figure was computed at. A project is **due** while the two differ.

| Change | What raises `value_revision` |
| --- | --- |
| A link or unlink, by hand, by a module or by the order join | `link_add` / `link_remove`, in the same transaction |
| A project merge that moves links | `P/commands/project-merge-reassign.command.ts`, same transaction, both projects. It moves links in SQL and announces nothing |
| An order's status | subscriber on `order.status_changed.v1` |
| A quote modified by an operator, approved, canceled, expired, closed as *Superseded* | subscriber on `rfq.modified.v1`, `rfq.approved.v1`, `rfq.canceled.v1`, `rfq.expired.v1`, `rfq.superseded.v1` |
| A quote moved to another Organization | subscriber on `rfq.parties_changed.v1` (`CT/quote-requests.ts:2323`) when `changed` holds `branch` |
| A quote assigned to somebody else; `quote_requests.visibility` or a permission changed | nothing: the figure is the same, and who may see it is asked at each read (R-1) |
| A customer's edit of a pending quote (announced by nothing) | the project's screen: a live figure that differs from the stored one raises it. The hourly check finds it otherwise |
| A quote becoming *Completed* (announced by nothing) | nothing is needed, see below |
| Two Organizations merged | `P/commands/project-merge-reassign-organization.command.ts` in its transaction, and again on `organization.merged.v1` for the survivor's projects, see below |
| The setting turned on; Projects or Quote Requests back on | not the counter: the sweep itself (R-4) |

**Subscribers raise it whatever the setting**, so nothing is missed while automatic values are off. Each is one
statement that reads nothing back: `update "projects" … where "id" in (select "project_id" from "project_links" where
"record_kind" = ? and "record_id" = ?)`. A record without a link touches no row, and no system scope is opened.

The raise is **plain SQL** (`set "value_revision" = "value_revision" + 1`), not an entity write: the entity's
`updated_at` has an update hook, and `version` must not move.

**Three quote events have no contract constant.** Contracts name *created*, *expired*, *shared*, *superseded*,
*parties_changed*, *assigned*, *resubmitted* and *created_by_admin* (`CT/quote-requests.ts:1474,2224-2358`).
`rfq.approved.v1`, `rfq.canceled.v1` and `rfq.modified.v1` are string literals at their emitters
(`QR/services/rfq-service.ts:1224,1230`, `QR/commands/quote-request-admin-commands.ts:304,369,544`). CRM
already subscribes with a private list (`CRM/index.ts:1830`). Projects does the same: `quote_requests` is
**not** touched. *Rejected*: adding the constants now, since other open branches edit that module.

**The sweep reads in the system scope**, which `quote_requests.visibility` does not narrow, as the port asks of a module that
stores a figure (`CT/quote-requests.ts:1838-1844`). So the stored figure counts every linked quote.

**Resubmitted** makes a **new** request from an ended one
(`QR/commands/quote-request-buyer-commands.ts:181`), which changes a project only once it is linked, and a link
raises the counter. No subscription is needed.

**Completed.** `QR/services/order-completion-reactor.ts` flips the status, sets `convertedOrderId` and appends
history; it changes no line. Under FR-005 a *Completed* quote keeps counting at the same amount until the
order joins, and the join is a link. One exception: the reactor can complete a quote that was canceled or
expired between placement and the reaction. The hourly check and the next open cover it.

**Concurrency.** One statement reads the project's `value_revision` and the database's `clock_timestamp()`;
**then** the links are read, then the records, all outside the writing transaction, because a port call inside
it would take a second connection. The write is one statement per batch:

```sql
with held as (select "id" from "projects" where "id" = any(:ids) order by "id" for no key update skip locked)
update "projects" p set computed_…, "computed_revision" = r."revision", "computed_at" = r."read_at"
  from held join (values …) r on r."id" = held."id"
 where p."id" = held."id" and p."merged_into_project_id" is null
   and p."computed_revision" <= r."revision"
   and (p."computed_at" is null or p."computed_at" <= r."read_at")
```

- A change after the read has raised `value_revision`, so the project stays due and is computed again.
- `computed_at` is the moment the read **began**. Two passes at the same revision can read an unannounced
  change differently; the one that began earlier cannot overwrite the later one.
- `skip locked` never waits for an editor; a skipped project stays due. Every statement that locks several
  projects (this one, the raise for a merge) takes them in the order of their ids, as
  `project-merge-finalize.command.ts` does, so they cannot deadlock.
- Overlapping passes need no claim: they do some work twice and cannot store a worse figure.

**The write is bookkeeping**: a Command with `skipAudit`; it moves neither `version`,
`configuration_version` nor `updated_at`. An editor's save is never refused because a quote changed.

**Rejected.** *One queue job per change with the project as job id* (CRM's `recalculate-one`): a change that
arrives while the job runs is dropped as a duplicate, which CRM repairs by looking again up to three times
(`CRM/services/opportunity-value-service.ts:43`). *Recomputing inside the subscriber*: the bus awaits
subscribers in turn.

**Merging two Organizations is not a move (FR-007a)**, but its steps are separate: `orders`, `quote_requests` and
`projects` each re-point their rows in the `records` phase, in batches, and a step of a module that is off is
*deferred* until it is back (`packages/platform/src/kernel/merge/runner.ts`). In between, a record and its link name
different Organizations. So the rule does not leave a record out while either of the two is being merged or was
merged away; `mergeWriteRefusal('organization', id)` of the platform answers that. The two raises above make the
sweep look again once the project's own step, and then the whole merge, are done. For a
limited reader the check on read (R-1) stays strict for quotes: a stored figure from a quote whose Organization differs
from the link's is *unavailable* while the merge runs. A stored figure from **orders** can stay visible in the list and in
analytics until the projects step raises the counter. It is made only of records linked to a project the reader still
sees whole, so it shows nothing new. The project's own screen is described in R-1.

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

**Decision.** The subscriber on `order.created.v1` writes one row to a small table, `project_order_joins`, and
a scheduled worker makes the link.

```sql
insert into "project_order_joins" ("order_id")
select ? where exists (select 1 from "project_links" l
    join "project_organizations" po on po."project_id" = l."project_id"
   where l."record_kind" = 'quote_request' and po."organization_id" = ?)
on conflict do nothing
```

The statement writes and reads nothing back, so it is not a probe. If `check:entry-scope` counts the subscriber as an
entry without a scope, it and the raises of R-2 get an entry in that check's `NO_SCOPE_NEEDED` with this reason.

The Organization in the event says cheaply whether the order can join anything: most orders write no row. The
statement answers nothing, so no system scope is opened. Every 20 seconds a scheduled tick takes the unsettled
rows, reads each order, asks `LinkService.holderOf('quote_request', …)` and calls `LinkService.link` in the
system scope.

- **Never delays or fails the order**: the event is emitted after the commit (`order-service.ts:3307`); the
  subscriber makes one short insert and catches and logs a failure. **It does not speak to Redis**, so a
  Redis that does not answer cannot hold later subscribers.
- **Recovery is built in**: the row is in PostgreSQL. A restart, a Redis outage or a frozen project loses
  nothing. A failed attempt is logged as a warning and tried again after 1, 5, 15 minutes and then hourly, for
  7 days; then the row is settled as `given_up` and logged as an error. **What can still be lost** is the moment between the order's
  commit and the insert: a process that dies there, or a failed insert. The failed insert is logged with the
  order's id; such an order is linked by hand.
- **The quote is asked for again under the Project's lock**: `holderOf` runs before the link's Command, so a quote
  unlinked or moved in between would leave the order in the wrong Project. The link is then rolled back, and the
  next attempt asks again where the quote is.
- **Final answers, settled and logged at `info`**: linked; no project; the Organization is not on the project;
  the record is already linked. They come from the existing checks of `P/services/link-service.ts`.
- **Never again**: a settled row stays, so a repeated event does nothing. **Linking or unlinking an order by any other
  caller settles its row as `by_hand`** in the transaction of `link_add` / `link_remove`, so an order unlinked by hand
  does not come back while the worker still tries. No other code looks for orders to link.
- **Settled once**: the worker settles its row **inside the transaction of its link**, after the project is locked:
  `update … set "settled_at" = now(), "outcome" = 'linked' where "order_id" = ? and "settled_at" is null`. If that touches no
  row, a person or another worker was first, and the link is rolled back. Every other settling and every new
  `next_attempt_at` carries the same condition, so the slower of two workers changes nothing.
- **History**: `history-service.ts` serves `action`, `before` and `after`, not the caller's source. So the
  link's audited state gains the key `joinedFrom: 'quote_request'` (a code, no quote id), and the history
  words it.

**Rejected.** *A queue job per order* (the first version of this plan): an unanswered `add` must not be awaited
(`packages/modules/quote_requests/src/backend/services/notifications/kick.ts`), and one lost to Redis is made by
nothing else. *An hourly search for quotes whose `convertedOrderId` is not linked* (`CT/quote-requests.ts:1543`
publishes it): it would also link orders placed before the quote was linked, or before this feature, and
orders unlinked by hand, and needs a marker for each. *Retrying in the process*: a restart loses the join.
*Linking inside the placement*: Projects can be off and must never fail an order.

## R-4 — Turning the setting on for a shop with many projects (FR-013)

**Decision.** One BullMQ Job Scheduler, `projects-value-sweep`, every 20 seconds, on the model of
`P/workers/stage-alert-worker.ts`. A tick asks one question outside any scope and enters the system scope only
when there is work. It takes batches of 200, in this order, until none is left or 50 batches are done; each
batch is selected anew, so a fresh change overtakes a running backfill:

1. **due** projects (R-2), those with `value_revision > 1` first, so never-touched ones wait;
2. while Quote Requests is present, projects **awaiting** it: source *quote* without an amount;
3. projects last checked more than an hour ago.

Each batch reads its links in one statement, its orders with one `findByIds`, its quotes with one `findByIds`
and one `amountsOf`. Projects with `value_retry_at` in the future are left out of every step.

- **Backfill**: column defaults (1 and 0) make every existing project due. No data migration runs, and nothing
  is computed until the setting is on.
- **Turned off and on again**: announced changes were marked meanwhile, so those projects are due and are taken by
  the first tick. No event and no extra job is involved. Changes nobody announces wait for the hourly check or the
  next open, as FR-012 allows.
- **Back from off**: `ctx.subscribe` does not run while the module is off and nothing is replayed. The hourly
  check catches up without relying on any activation event: up to an hour, as FR-013 says.
- **A failing project**: if a batched read fails, the batch is tried project by project. One that fails gets
  `value_retry_at` 15 minutes ahead and is logged once with the full error and its id. If **two or more were tried and all
  failed**, their owner looks down: they get one minute instead and share one log line, and later batches of the pass
  that fail are put off the same way without single tries. A batch of one counts as a failing project, not as an
  owner that is down. **Every failure sets `value_retry_at`, and the pass always goes on** to its next batch and step, so a
  few failing projects cannot keep the awaiting and hourly steps from running. A success clears the column.
- **Time limits**: a change is taken within one tick, so the list follows in about 20 seconds plus the batch,
  within the minute of SC-002. A backlog larger than one pass delays only untouched projects.
- **Cost**: 50 000 projects are 250 batches, or five ticks at the cap, and the same once an hour. That is
  arithmetic, not a measurement; T052 measures it.

**While Quote Requests is off**: orders still compute. A project with linked quotes and no counting order is
stored as *awaiting*, and reads as unavailable to everybody, as the spec asks.

**Rejected.** *Raising the counter of every project, or asking a queue for a recheck, when the setting is turned on*:
the first locks the whole table inside a subscriber, the second can be lost; neither is needed. *Computing while the setting is off*: work nobody asked for.

## R-5 — The computation rule (FR-001 – FR-009)

Pure function `computeProjectValue` in `P/domain/computed-value.ts`; amounts are decimal strings added
as `bigint` hundredths.

- **Orders**: every linked order whose `status` is not `ORDER_STATUS_CANCELLED` (`CT/orders.ts:1373`).
  The amount is `OrderRecord.subtotal`: the sum of line nets before the discount, delivery and
  surcharge (`ORD/services/order-money.ts:107`, `subtotal: moneySum(nets)`; stored at `ORD/services/order-service.ts:3101`),
  which is FR-008. Since a discount lowers the VAT it has a net of its own, `discountNet`, beside the subtotal and not in it.
  `subtotalGross` and the lines' `discountNet` are not used.
- **Currency**: that of the earliest `placedAt`. Orders in another currency are returned as left out.
- **Quotes**: latest `createdAt` among those neither *Canceled*, *Expired* nor *Superseded*, else among all; quotes
  whose published `amount` is `null` are removed first (FR-006). `agreement` is carried as published. The status
  *Superseded* came after this rule was agreed; the owner decided on 2026-12-28 that it has ended (plan.md, OQ-3),
  also when the quote that superseded it is not linked.
- **What it answers** names the records the figure comes from: the id of the quote, or of each counting order. The verdict of R-1,
  `counted` and `computed_quote_request_id` need them.
- **Same moment**: the lower number is earlier. Numbers carry per-channel prefixes and suffixes, so
  they are compared by code with digit runs as numbers (`Intl.Collator('en', { numeric: true })`), then
  by id.
- **A linked record whose Organization is not the link's** does not count, for orders and quotes alike, even if
  its new Organization is on the project (FR-007a). The rule is given the link's Organization beside each
  record and returns the left-out ones with the reason.
- **A linked record its owner no longer answers** does not count.

*Rejected*: reusing CRM's `value-calculation.ts`. It adds orders and quotes and uses gross, and a module
may not import another's internals. A shared package for ten lines of addition is not justified.

## R-6 — Override (FR-019 – FR-025)

**Decision.** One column, `value_overridden`, beside the manual `value_amount` / `value_currency`. It
is written by `projects.project.create` and `projects.project.update` through an optional
`valueOverride` boolean, under the existing `version`.

- **Database rule**: `check (not value_overridden or value_amount is not null)`, **with a trigger before it**. The
  version now deployed clears the value without knowing the flag (`P/services/project-service.ts:665-674`,
  `P/commands/project-merge-finalize.command.ts:59-62`); the check alone would turn those writes into a `500` during a
  rolling deployment or after a rollback. A `before insert or update` trigger sets the flag to false whenever the
  amount is null, and runs before the check. So clearing the value ends the override whoever does it, and an amount
  written later does not bring the override back (FR-023). *Rejected*: reading a flag without an amount as
  automatic and keeping it: the next amount written by the deployed version would become an override nobody chose.
- **`value` alone** changes the manual value only (FR-023). `valueOverride: true` needs an amount in the
  request or stored, else `422 PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT`.
- **An override can end without a named choice**: by `value: null`, and by a merge that takes an empty value. The new
  code sets the flag to false **itself** and records it, whether the setting is on or off (FR-022); it does not leave
  that to the trigger, which writes no history. When the **deployed version** clears the amount, the trigger ends the
  override and history shows only the cleared value. This gap exists only while that version runs, and is accepted.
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
  Protected by `configurationVersion`, as the set is today. `applyOrganizations` opens its Command only when
  an Organization is added or removed (`P/services/project-service.ts:927`); a change of roles alone must open
  it too, so that it is held to the version, raises it, and is refused during a merge. `projectCommandPort.setOrganizations` stays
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
- **No refinement on the schema**: `P/services/project-command-port.ts` takes `CloseProjectBodySchema.options` and
  calls `.omit` on them, which a refined schema refuses. "At least one" is one shared function, asked by the
  **route**, which answers `400 VALIDATION_FAILED` at `lossReasonId`, and by the **port** after its parse, which
  answers `422 VALIDATION_FAILED` with the same path. Both are today's answers (`parseOrRefuse`, same file).
- **`ProjectCloseInput` is written by hand** (`CT/projects.ts:1388`), not derived from the body, and is widened
  separately.
- **Reopening clears both sets by a trigger** on `projects`: when `state` becomes `open`, the rows of both join
  tables go. The version now deployed reopens by clearing only `loss_reason_id`
  (`P/services/move-service.ts:370`); without the trigger its leftovers would return at the next close. Closing
  replaces the rows, and reads take them only for a project in the matching state. The module already has a
  trigger on this table (`projects_open_has_current_stage`, `20261026T144350_projects_init.ts:246`).
  *Rejected*: deleting in the reopen Command only, for the reason above; comparing `closed_at` on both sides: it
  works, but leaves stale rows that keep a reason "in use".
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
`https` address, no user name or password, no whitespace or backslash, at most 2 048 characters, and **no
control, format or line-separator character** (`\p{Cc}`, `\p{Cf}`, `\p{Zl}`, `\p{Zp}`): the shared pattern alone accepts
bidirectional and zero-width characters. Used on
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

**A host that is not plain ASCII** may look like another one. It is not refused, as such names are real; the
link shows the host as the browser parses it (`xn--…`) after the address. All links are drawn by one kit
component, `WebAddressLink`, which calls `webAddressHref`.

The link uses `target="_blank"` and `rel="noopener noreferrer nofollow"`, as `ReferenceText.tsx:186`.
The shared panel gives the link to quotes without a change in `quote_requests`.

## R-10 — Delivery in six pull requests

See plan.md § *Delivery*. The parts are separable, but A, B and C edit the same shared files
(`CT/projects.ts`, `P/index.ts`, the manifest, both i18n bundles, the OpenAPI baseline, the module page),
so at most two project streams run at once.

## Where the spec and the code disagree

The findings of the first version (which orders name a quote, the hour after Projects was off, the comparison of
numbers, ending an override while off, names in history, moved records, a linked opportunity's own value) are
answered in `spec.md`. The moved record is FR-007a, the hidden quote FR-014. FR-005 was agreed before the quote
status *Superseded* existed; the owner decided on 2026-12-28 that it counts as ended (plan.md, OQ-3).
