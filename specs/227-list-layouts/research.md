# Research: List layouts, and the columns, search and filters a sales team needs

Decisions for [spec.md](./spec.md), read against `master` at 182ca08d91. Each one is *decision, why, rejected*.
Paths: `CON/` = `packages/contracts/src/`, `KIT/` = `packages/admin-kit/src/`, `MOD/` = `packages/modules/`.

| | Decision | Slices |
| --- | --- | --- |
| R1 | Own layout: a new administrator preference `listLayouts` | 1 |
| R2 | One layout hook and one *Columns* dialog; structural columns never reach them | 1, 2 |
| R3 | An explicit `columnsOrdered` mark on a saved view | 2, 6, 9, 11 |
| R4 | Source quotes through a condition and a cell lookup, both owned by `quote_requests` | 3 |
| R5 | Account managers through one tree walk inside the reader's reach | 5 |
| R6 | A `list_column` option, and one port answer of offered fields | 7, 9, 11 |
| R7 | Amount range, created range and product search | 2, 9, 10 |
| R8 | Query cost, and indexes only after a measurement | all |
| R9 | Threat model | 3 mainly |
| R10 | Splitting slices into pull requests | all |

---

## R1. Where the own layout is kept

**Facts.** `specs/164-admin-user-preferences/` keeps one row per administrator and key in
`admin_user_preferences` (jsonb). The key set is closed, writes are strict and reads tolerant
(`CON/admin-preferences.ts`, `MOD/admin_users/src/backend/services/admin-preference-document.ts`).
`listPageSizes` and `listViewModes` are maps keyed by list id, merged under a row lock by `writeListMap` in
`admin-preference-service.ts`. Preferences arrive with `/admin/me`, before a list screen renders. The browser
store (`KIT/lib/admin-preferences/store.ts`) shows a change at once, keeps one write in flight per key with the
newest behind it, sends changed lists only, and raises one *could not be saved* notice per failure.

**Decision.** A seventh key, `listLayouts`: a map from list id to an ordered array of column ids. `null` forgets a list.

- **List ids** are the page-size ids already in use: `organizations`, `orders`, `quote-requests`,
  `projects-list`. The moderation queue uses `organizations` (FR-013).
- **Bounds.** At most 100 ids in a layout, each 1 to 80 characters, no duplicates; at most 128 lists, as the other maps;
  and at most 32 KiB for the whole stored map, judged on the merged value. Over a bound the write is refused with the
  code the sibling maps use, and nothing is stored.
- **Custom-field column ids** are `cf.<key>`. A key may have 64 characters
  (`/^[a-z][a-z0-9_]{0,63}$/`), so the id may have 67; this is why the bound is 80 and not 64. Built-in ids hold no dot.
- **Unavailable columns (FR-005).** The server keeps ids as opaque text and never judges them. The browser holds the
  stored array and the offered set. On a change it rebuilds the array: every stored id that is not offered now stays
  behind the stored neighbour it followed. *Hidden* and *unavailable* cannot be confused: an offered id missing from the
  array is hidden; an id in the array that is not offered is unavailable. When 100 ids are reached, unavailable ids are
  dropped first, the last ones first.
- **Rapid changes** use the store's queue unchanged. **Two tabs or devices**: the row lock keeps other lists
  intact, and for one list the last stored write wins, as the spec says.
- **No flash (FR-011).** The hook reads the store synchronously in the first render. When preferences are unavailable the
  store answers *none*, so the built-in layout shows.
- **Preferences unavailable.** As for every other preference, a change applies for the session and nothing is sent, so
  no notice appears: the shared store raises *could not be saved* (`adminPreferences.saveFailed`) only when a write
  fails. A layout chosen then was built from the built-in one, since the stored one was not known, so when loading
  succeeds the store does **not** replay it blindly: if the loaded document already holds a layout for that list, the
  stored one wins and the session's change for that list is dropped (replaying it would erase stored columns and order,
  FR-005); if it holds none, the change is written; a restore (`null`) is always written, and so is a layout chosen
after a restore in the same session, since it was no longer built over a stored one. Only `listLayouts` does this;
  the other maps replay as before.
- **No migration**, no audit (FR-012): the service already carries that exemption.

**Rejected.** *A table of its own*: a second store, queue and failure notice for the same kind of value.
*Browser storage*: does not follow the person (FR-003). *Storing hidden columns instead of shown ones*: a column added by
a release would appear by itself, against FR-006. *Letting the server drop unknown ids*: it cannot know another module's columns or
which module is off, and would lose them. *Raising nothing and using 64*: a long field key would make every write fail.

## R2. The shared layout control

**Facts.** `ResponsiveColumn` (`KIT/components/ResponsiveTable.tsx`) has `id`, a `ReactNode` header, `primary`,
`hideOnMobile`, `render`, `sortKey`. The phone card shows `primary` columns as its headline, then the others in array
order, leaving out `hideOnMobile`. `KIT/components/reorder/` has `useReorderList` (drag, keyboard, one announcement text),
`TouchReorderButtons` and `ReorderAnnouncer`; `KIT/components/modal-dialog/ModalDialog.tsx` is the only allowed dialog.
The orders list has a `MultiSelect` picker and its own `select` column. The unmerged branch of
spec 228 adds `structural?: boolean` to `ResponsiveColumn` and uses it for card layout and clicks.

**Decision.** Two exports in `KIT/components/list-layout/`:

1. `useListLayout({ listId, columns, view })` takes **only the columns a layout may hold** and answers the ordered columns
   to draw, the picker's entries, `change(ids)` and `restoreDefault()`.
2. `ListLayoutButton` opens a `ModalDialog` titled *Columns*: shown columns in order, then the rest; a checkbox, the drag
   handle and the touch buttons per row; *Restore default*. Every change applies and is stored at once. The list is a
   `useReorderList` over the shown columns, so drag, keyboard and buttons share one announcement. Showing and hiding announce too.
   A column held by the keyboard is the one exception: a preview, drawn at once and stored once on the drop, which
   Escape throws away without a write. It is bound to the stored layout it started from, so a load or refetch that
   changes that layout ends the grab instead of writing a stale order or restoring a stale one; any other action ends
   the grab as a drop first. *Rejected: a checkpoint written back on Escape* — it wrote over whatever was stored since
   the grab began, a loaded layout included, and a grab abandoned without a drop kept the old checkpoint.

`LayoutColumn<T>` extends `ResponsiveColumn<T>` with `label` (plain text, as `header` may be a node), `builtIn` (part of the
built-in layout) and `identifying`. An identifying column has a disabled, ticked checkbox with its reason; it can be moved.
If a stored layout lacks it, it is drawn first.

**Structural columns (FR-008).** They are never passed to the hook. The screen draws `[select, ...layout.columns]`, and row
actions stay `renderActions`. So nothing in this feature reads or adds `structural`, and it does not matter whether slice 1
or 228 merges first; whoever is second only keeps the composition. A contextual column is composed the same way:
`withContextualColumn(columns, column, 'status')` puts *Waiting because* after status, or last when status is hidden.

**Phone.** `hideOnMobile` applies while the **built-in** layout or an **earlier** view, one without the order mark, is drawn, so nothing changes after an upgrade
(SC-003). In an own layout or a view with the mark, every chosen column is on the card, in the chosen order: a person who added a
column and does not see it would take the control for broken. `primary` columns stay the headline, in layout order.

**Falling through (FR-002).** A stored layout with no id offered to this reader counts as none. The hook's layers are an
ordered list with one entry today, own; the built-in layout ends it. No group layer, parameter or type is added now.

**Rejected.** *Extending the `MultiSelect`*: it has no order and no room for a move button at 360 px. *A menu instead
of a dialog*: moving with the keyboard inside a menu fights its arrow keys. *Drag on the table header*: not usable by touch,
and FR-009 forbids drag as the only way. *Adding the same `structural` field here*: a sure conflict in one hunk, and
it would switch 228's card behaviour on for the orders list unannounced. *A flag on `useReorderList` rows for hidden ones*:
the order of a hidden column means nothing.

## R3. Saved views and column order

**Facts.** `savedListViewSchema` (`CON/saved-list-views.ts`) stores `visibleColumns` in click order, at most 64 ids of 64
characters. Lists draw the built-in order. `SavedViewsControl` tells its list only when a view is chosen: choosing *none*,
deleting the view and finding it gone only clear its own state. Eight lists use it. Project views have **no**
`visible_columns` column (`MOD/projects/src/migrations/20261122T074256_projects_list_saved_views.ts`).

**Decision.**

- **The mark.** An optional `columnsOrdered: boolean` on the create, update and answer schemas of the lists of this
  feature, stored as `columns_ordered boolean not null default false`. Earlier rows read `false` and keep the built-in
  order. The new screens send `true`. An API client that sends columns without it gets `false`, as before. A
  `PATCH` with `visibleColumns` and no mark sets `false`, so a mark never outlives the columns it was given for.
- **Opt-in.** `SavedViewState` gains the optional field, and it travels only inside `current`, from a list that
  sets it. The other lists send the same body as today.
- **Clearing.** `SavedViewsControl` gains an optional `onClear`, called when the selected view is unselected, deleted or gone.
  A list that passes none behaves as before. Filters stay as they are today: only the columns return (FR-014).
- **Column ids.** From slice 2a, before any list has a `cf.` column, `savedListViewColumnsSchema` allows 80 characters per id and 100 ids, the bounds of R1. Sort fields keep 64.
  Widening accepted input is additive.
- **While a view is applied** the hook's `view` layer holds its columns. A change edits that layer in memory and never the own
  layout (Q-15). A view with `visibleColumns: null` or empty adds no layer (FR-015).
- **Organizations** get their own table and routes, copied from the project list's schema (unique owner and name index) and the
  order views' service. The permission is `customers:read`, the list's own. `rules-parity.test.ts` gets one adapter row.

`onClear` moves from slice 6 to **slice 2**: the order list has saved views already, and without it the own layout could not
come back after a view, which story 1 scenario 6 requires.

**Rejected.** *Judging by date of creation*: a restore or an import changes it, and an API client saves unordered columns today. *A
version number*: one bit is needed. *A new field `orderedColumns` beside the old one*: two fields that can disagree.
*Rewriting earlier views into built-in order*: their owners' rows change, and a later built-in order would no longer apply.
*One shared views table*: 147 chose a table per module, and a module must be removable with its data.

## R4. The source quote on the order list

**Facts.** `orders.source_quote_request_id` has a partial index. `OrderListService.list`
(`MOD/orders/src/backend/services/order-list-service.ts`) builds one `base` condition used by the rows, the total and both status
counts; the export calls the same method. The same method also serves `orderListPort` (customer history, and the pickers of
tasks, projects and CRM) and the assistant tool (`prompt-tools.ts`), and all pass `q`. The visibility rule is
`quote_requests`' own (`services/quote-visibility.ts`). The custom-field filters are the precedent
for one module handing another a condition: `CustomFieldListFilterPort.condition` answers `{ sql, params }`.

**Decision.** A small port of `quote_requests`, `quoteRequestSourceLookupPort`, for the **ambient administrator** only:

- `numberCondition(fragment)` answers a sub-select of quote ids, or `null` when this reader can match none. The sub-select
  holds the number fragment (taken literally, any case), the organization reach and the visibility rule.
- `numbersOf(quoteIds)` answers `{ id, businessId }` for those the reader may see, in one read.

Both start with the same gate: the caller is an administrator holding `rfqs:read` or `rfqs:handle`, else nothing. A customer, an API
key and the system, also when it acts for an administrator, get nothing: this is a question of the administrator's own request. A missing context, or a
setting or permission that cannot be read, throws, and the request fails (FR-054).

Orders adds `source_quote_request_id in (<sub-select>)` to the `or` of `q`, inside `base`. So rows, total, both counts, every sort,
pages and CSV follow from one condition. It is asked **only** when the caller passes `includeSourceQuotes`, which only the
list route and the export route do. The other callers stay exactly as they are. Cells belong to the option
`adminColumns`, off by default and set by the list route alone. It covers every row field of this feature, so the export (FR-046), the buyer's history, the customer panel and the port keep today's rows.

The row field is `sourceQuote: { id, businessId } | null`. It is `null` for an order with none and for a hidden one alike.
The screen offers the column when `quote_requests` is present and the reader holds either permission. With the module off
neither method is called.

**The cap.** There is none, because there is nothing to cut. A one-letter fragment matches nearly every quote, so any
limit on ids is reached at once:

| Alternative | When the limit is reached | Verdict |
| --- | --- | --- |
| Id list, cut at N | Orders are missing with no sign, and counts are wrong. Which ones are cut can depend on quotes, hidden ones too if the cut is made before the rule | Rejected |
| Id list, refuse above N | "Too many matches" tells how many quotes there are, and breaks the ordinary search of a short text that works today | Rejected |
| Id list, a flag *results incomplete* | An honest message, but the total and CSV are still wrong | Rejected |
| Ids of quotes named by orders in reach, sent back to quotes | Reads every order; two large id lists in turn | Rejected |
| **A condition** | No list, no limit. The database joins it, and the text never leaves the statement | **Chosen** |

The fragment is bounded by the length of `q`.

**Why a new port and not a method on `quoteRequestReadPort`.** The two answer different questions: that port reads a quote for
another module's work, this one tells what one administrator may find. A new method there would also break every fake
and overlay that implements the port (`specs/conventions/contract-surface.md`). The spec's table says *new port method*; this is
one, on a port of its own.

**Rejected also.** *Copying the number onto the order*: the order would then hold it for readers who may not see it, and every
reader of orders would have to hide it. *Orders asking the rule and writing the SQL*: FR-054 forbids it. *A mark that a
quote exists*: Q-4.

## R5. Account managers

**Facts.** `organization_sales_rep_assignments` is unique per organization and administrator, with an index on each. Reading it
needs `organizations:assign-sales-rep` today (`routes.sales-reps.ts`). `organizations.path` holds the ids from the root down
to the organization, at most ten. The table `organization_reach_governor` holds the nearest assigned
organization at or above each one.

**The governor table is not the answer.** Reach without `organizations:rollup` counts only an organization's own assignment
(`organizations_reach_split`). For such a reader a branch can be in reach while its head office, which somebody
else looks after, is not. The governor row then names that head office. FR-025 wants the nearest one **in reach**, and FR-057 forbids naming the other.

**Decision.** `organizations` owns one SQL fragment, `effectiveManagersSql(alias)`: a lateral that splits the path, keeps the
organizations in the reader's reach (`orgScopeSql`), keeps those with an assignment, and takes the nearest, the organization
itself first. A path that is not readable (`organizations_tree_path_readable`) gives the organization itself only. It is used three ways, through a new port `organizationAccountManagersPort`:

- `managersOf(organizationIds)`: one statement for a page, then one `adminUserReadPort.findByIds`. Order: display name,
  then id. Each organization gets `{ managers: [{ id, name }], inherited }`.
- `condition({ adminUserIds, unassigned })`: a sub-select of organization ids, for the order list's filter.
- `options()`: the administrators who may be named to this reader: those assigned to an organization in reach.

All three are for an administrator's request only; any other caller gets nothing, and a missing context throws. A deleted organization names nobody: its orders show an empty cell and count as *Nobody assigned*, and the walk skips it.

*Nobody assigned* means no manager by the same rule: a branch whose managers are out of the reader's reach reads as unassigned, in the
cell and in the filter alike. The cell and the filter share the fragment, so they cannot disagree.

**Who may read (FR-055, FR-056).** The organization list answers managers under `customers:read`; the order list under
`orders:read`, with its options at `GET /api/v1/admin/orders/salespeople`. No permission to read administrators is asked. The cell is only ever
filled for a row already in reach. Names and ids only: no e-mail. The route `/sales-reps` keeps its permission. A deactivated
administrator is named. An id that no longer resolves is left out of the names.

The two reads per page do not depend on the number of rows (SC-005). An organization filter by manager is not asked for and not added.

**Rejected.** *The governor table with a reach check*: leaves the cell empty where a higher, reachable organization has a manager.
*A walk in TypeScript with `findByIds` per level*: up to ten reads, and the filter needs SQL anyway. *A stored effective
manager*: depends on the reader. *New methods on `SalesRepAssignmentPort`*: breaks its implementers, and that port is about the
right to reach, not about names.

## R6. A custom field as a column

**Facts.** A definition has `listFilter`; the registry (`MOD/custom_fields/src/backend/services/custom-field-registry.ts`) says per
record type whether the option exists. `adminAccess` is `edit`, `read` or `hidden`. The organization list already answers
`customFieldValues` and stays as it is (FR-030). Orders, quotes and projects answer none on their lists.

**Decision.**

- A definition gets `listColumn` (column `list_column boolean not null default false`), beside and independent of `listFilter`. A registry
  marker `listColumn: true` is set per type **in the slice whose list shows it**: `organization` in 7a, `order` in 7b, `quote_request`
  in 9c, `project` in 11b. Elsewhere, and on a `page_builder` field, `true` is refused with `list_column_unsupported`.
- `customFieldListColumnPort.offered(entityType)` answers the served definitions with the option on and access other than
  `hidden`: key, value type, label, translations, options. It is a port of its own beside `customFieldListFilterPort`, for the reason of R4.
- Each list has `GET …/custom-field-columns` under the list's permission **and** `custom_fields:read`.
- **Values.** The orders, quotes and projects services build `customFieldValues` for the page from the row's stored values, cut to the
  offered keys, and only when the route found `custom_fields:read`. Without the permission or without an offered field the key is
  absent. The export asks for none. The cut keeps the row small and in step with
  the picker. It is **not** a way to protect a value: the record's own answers are unchanged (FR-029).
- **Cell.** `CustomFieldCell` in the kit: option labels, localized date and number, yes/no. Long text is cut at two lines, and the whole text opens
  from a focusable button. It reuses the formatting of the existing field display. The link for a web address waits for that kind of field.
- **No flash.** Labels come from a second request. While a stored layout or a view names a `cf.` id and that request is open, the
  table stays in its loading state. If the request fails, the list opens without those columns, keeps their ids (R1) and works.
  A layout without a `cf.` id never waits.
- Not sortable. A carried value is the order's own (FR-059); the documentation says so beside the option.

**Rejected.** *Using `listFilter` for both*: the spec wants them independent. *Values for every field, hidden in the browser*: not
what FR-030 asks, and a large row for nothing. *Offering the option on all four types at once*: a switch that does nothing until a later slice.

## R7. Ranges and product search

**Net amount.**
- *Orders* compare `orders.subtotal`: the goods' net value before the discount (`CON/orders.ts`, the note on the amount fields).
  Parameters `netMin`, `netMax`, `netCurrency`. The bounds are included. A range without a currency is `400`, and so is a reversed one. The
  currency alone filters nothing. The gross range stays as it is.
- *Quotes* use the list's **existing** `currency` filter as the currency of `amountMin` / `amountMax`, so the list has one currency
  box. `quoteAmountSql` turns *no price* into 0 for the sort and would let a priceless quote match a range from 0. The filter uses the
  sum **without** that coalesce: no priced line gives `null`, which matches nothing. A partly priced quote has the amount its row shows.
- A reversed range is `400` on both lists, as a reversed created range is.
- Bounds are decimal text with at most two places, bound as `numeric`; no floating point.

**Created range (quotes).** `createdFrom`, `createdTo`, `YYYY-MM-DD`, both included, in the platform's reporting time zone. The filter PR of
`specs/225-quote-decline-reasons/` brings the same rule for `closedFrom` / `closedTo`, and with it the link from `quote_requests` to
`reportingTimeZonePort` (UTC while `analytics` is off). Slice 9 uses that helper and adds no second one. If that PR lands
without a reusable helper, slice 9's first task extracts it. The condition is `created_at >= start of first day and < start of the day after the last`, so
days of 23 and 25 hours are right.

**Product search (quotes).** `product`, repeated up to three times, each trimmed, 1 to 100 characters; empty ones are ignored; a fourth is `400`.
Every term adds one `exists` over the quote's lines to the `and` list, so terms are judged alone and all must hold. A line matches a term when its stored
`product_name` or `variant_label` contains it, its `product_id` is among the products the catalogue finds, or its `variant_id` is among the variants.

The catalogue answers through `catalogProductFragmentPort.conditions(fragment)`: **two** sub-selects, `products` (code or name) and `variants` (code), kept
apart. The existing admin search is not reused as it is, because there a variant's code finds its product, which would match lines of other
variants (FR-039). It includes deleted products and variants, whose rows keep their last code. It does not narrow by product
visibility: a line already on a visible quote stays readable (spec, *Assumptions*). It is documented as being for matching lines the reader may
see, never for listing products.

The stored key `products.admin_search_key` is name, space, code. A fragment that spans both would match neither alone, so the key is used
to find candidates by its trigram index, and `admin_name_key` or `lower(sku)` confirms them.

**Rejected.** *One amount parameter with the currency inside*: harder to read and to save in a view. *A second currency box on quotes*: two that can
disagree. *Ids from the catalogue with a cap*: the table of R4 applies unchanged, "a" finds thousands of products. *One `exists` for all
terms*: would ask one line to hold all three. *Storing codes on lines*: changes old quotes, and the present code is what the spec asks for.

## R8. Query cost and indexes

No index is added on a guess. Each candidate below has a measuring task: `explain (analyze, buffers)` on a scratch database with at least 100 000
orders, 50 000 quotes with 5 lines each, and 10 000 organizations. The index is added only when the plan reads the whole table **and** the statement
takes over 200 ms, and the numbers go into the pull request. The 200 ms are the constitution's
figure for product search, used here for every list; the sizes are this plan's own, many years above the constitution's volumes. An index migration sets `lock_timeout` and uses `if not exists`.

| New read | Cost | Candidate index |
| --- | --- | --- |
| Net range on orders | One more predicate. Counts read every matching order today; a filter makes them fewer | `orders (currency, subtotal)` |
| External references per page | 1 read by order ids; unique index on `(order, system)` | none |
| Quote number in the order search | One hashed sub-select per statement, four statements. Scans quote numbers | trigram on `quote_requests.business_id` |
| Source quote cells | 1 read by primary key per page | none |
| Managers per page | 2 reads: walk (page × at most 10), names | none |
| Salesperson filter on orders | The walk over all organizations in reach, once per statement | none first; else start from the chosen managers' organizations |
| Salesperson options | Distinct over assignments in reach | none |
| Branch marker | 2 reads: parents' names, which page rows have a child in reach | none, `organizations_parent_id_idx` exists |
| Custom-field values | None: they are on the row | none |
| Quotes sorted by created | Sort of all visible quotes | `quote_requests (created_at, id)` |
| Quotes by assignee | One predicate | `quote_requests (assigned_admin_user_id)` |
| Quote amount range | The line sum per quote left by the other conditions and the currency | none; it needs a stored amount, not an index |
| Product search | Up to three `exists` with two hashed sub-selects each. The catalogue has trigram indexes on `admin_search_key` and `lower(sku)` | `quote_request_items (product_id)`; trigram on `product_name` |

Order counts add **no** read per order: every new filter is part of the statement that already runs.

## R9. Threat model

**Protected**: that a hidden quote exists, its number, its products, its assignee; the name of an organization or manager out of reach. **Attacker**: a signed-in administrator with a legitimate but narrower right, who may call the API directly
and share saved views. An operator of the database is out of scope.

**Invariant for slice 3**: *for every request, every answer of the order list for an order with a hidden source quote equals the answer for
the same order with none.* The test builds the two orders alike and compares whole answers (SC-002).

| # | Way in | Control | Slice |
| --- | --- | --- | --- |
| T1 | Search the number, read rows, total, either count, any page or sort | One condition inside `base` | 3 |
| T2 | CSV rows and the header `x-export-row-count` | Same condition, same flag; `x-export-truncated` follows from the same total | 3 |
| T3 | The cell or an extra field | `null` for both cases; no reason, no log text to the reader | 3 |
| T4 | A limit that is hit by hidden quotes | There is no limit (R4) | 3 |
| T5 | A reader without a quote permission, by API | The gate is in the port, not in the screen | 3 |
| T6 | Customer history, customer panel, pickers, assistant | Both options are off by default; the port answers only an administrator's request | 3 |
| T7 | A failing setting or permission read | Throws; the list answers an error, never without the condition | 3 |
| T8 | `%`, `_`, `\` or SQL in the text | Escaped and bound; no text is spliced | 3, 10 |
| T9 | Behaviour that differs for a hidden and an unknown number | The same statement runs for both, and `null` depends on the reader alone | 3 |
| T10 | A saved view or layout naming the column, or a manager's id | Grants nothing; the filter shows *unavailable* for a name not in the reader's options (FR-058) | 3, 5, 9 |
| T11 | Salesperson options of the quote list name somebody assigned only to hidden quotes | Options are read through the list's own visibility and reach | 9 |
| T12 | An inherited manager reveals a head office out of reach | The walk skips it; `inherited` carries no organization | 5 |
| T13 | *Nobody assigned* tells that a manager exists elsewhere | Cell and filter both say unassigned | 5 |
| T14 | The branch marker | *Branch* without a name when `parentOutOfReach`; *Head office* counts branches in reach only | 8 |
| T15 | Product search over hidden quotes | An added `and`, after visibility and reach, for rows and total | 10 |
| T16 | Product search used to list the catalogue | Answers quotes only; the port's condition never leaves the server | 10 |
| T17 | A new row field reaching a buyer or another screen | `adminColumns` is off by default; T202 compares whole rows | 2, 3, 5, 7 |
| T18 | A value carried from a hidden quote to its order | Accepted by FR-059: it is the order's own value. Documented beside the option | 7 |

Slice 3 has a security review of its own before merge; the reviewer gets this section.

## R10. Slices and pull requests

Slice numbers are the spec's; spec 228 cites them. Seven are split, because contract, screen and migration together would be too large to review:
1a kit and preference, 1b organizations · 2a orders layout and external reference, 2b net amount · 5a organizations, 5b orders · 6a organization views, 6b kept
order · 7a option and organizations, 7b orders · 9a layout, columns, sort, 9b filters, 9c custom fields · 11a layout, 11b custom fields.
**Rejected**: *one PR per slice*, reviews of 40 and more files; *all backend first*, parameters nobody uses.
