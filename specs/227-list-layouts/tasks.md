---
description: "Task list for feature 227 — list layouts, and the columns, search and filters a sales team needs"
---

# Tasks: List layouts, and the columns, search and filters a sales team needs

**Input**: `specs/227-list-layouts/` — `spec.md`, `plan.md`, `research.md` (R1–R10), `data-model.md`, `contracts/`.

**Tests** are required (Constitution III). A test task stands before the code it proves and is **seen failing first**. Each names the defect it guards and sits at one
layer, the cheapest that can catch it. No test repeats another layer, checks copy, a manifest literal or a type. A claim that something is absent has a control where it
is present.

- **[P]** can run beside its neighbours (other files, nothing unfinished needed). Numbers are `T` + slice + two digits.
- Paths: `CON/` = `packages/contracts/src/`, `KIT/` = `packages/admin-kit/src/`, `ORG/` = `packages/modules/organizations/`,
  `ORD/` = `packages/modules/orders/`, `QR/` = `packages/modules/quote_requests/`, `CF/` = `packages/modules/custom_fields/`, `PRJ/` = `packages/modules/projects/`,
  `CAT/` = `packages/modules/catalog/`, `AU/` = `packages/modules/admin_users/`, `BT/` = `backend/test/`, `AT/` = `admin/test/`,
  `UP/` = the upgrade notes page of the release being built, `docs/docs/upgrading-an-instance/<version>.md`, and its Polish page.
- *Pages* = the module's `docs/<id>.md`, its Polish page `docs/i18n/pl/docusaurus-plugin-content-docs/current/modules/<id>.md`, then
  `pnpm --filter backend run docs:translations:pin`.
- *OpenAPI* = re-record `BT/fixtures/openapi-baseline.json` as the header of `BT/contract/kernel/openapi-baseline.test.ts` says, and read the diff.
- *Strings* = the owning `i18n/en.json` and `i18n/pl.json`; for the kit, `packages/modules/_i18n/i18n/`.
- Migrations: `pnpm --filter backend run migration:new -- --module <id> --name <slug>`, then `pnpm --filter backend run composer:generate`; commit the registry.
- Run tests one path at a time, at most 2 workers: `pnpm --filter backend exec vitest run --maxWorkers=2 <path>`, the same with `--filter admin`,
  `--filter @endora-commerce/<package>`. **Every Verification line also means** `typecheck` and `lint` of the touched packages, after `pnpm run build:packages`.

## Shipping: slices → pull requests

| PR | Tasks | Needs | Reviewers beside code review and QA |
| --- | --- | --- | --- |
| **1a** Preference and kit control | T101–T110 | — | designer |
| **1b** Organizations | T111–T117 | 1a | designer |
| **2a** Orders: layout, reference | T201–T211 | 1a | designer |
| **2b** Orders: net amount | T212–T218 | 2a | — |
| **3** Orders: source quote | T301–T317 | 2a | **security (own review)** |
| **4** Group defaults | none, deferred | Q-16, staff groups | — |
| **5a** Managers on organizations | T501–T510 | 1b | security |
| **5b** Salesperson on orders | T511–T520 | 5a, 2a | security, database |
| **6a** Views on organizations | T601–T611 | 1b, 2a | — |
| **6b** Kept order on orders | T612–T616 | 6a | — |
| **7a** Column option, organizations | T701–T714 | 1b | designer |
| **7b** Custom fields on orders | T715–T720 | 7a, 2a | security |
| **8** Branch marker | T801–T806 | 1b | security |
| **9a** Quotes: layout, columns, sort | T901–T910 | 6b, outside work | designer |
| **9b** Quotes: filters | T911–T921 | 9a, 2b, 5b | security, database |
| **9c** Quotes: custom fields | T922–T926 | 9a, 7a | — |
| **10** Quotes: product search | T1001–T1011 | 9b | security, database |
| **11a** Projects: layout | T1101–T1108 | 6b, outside work | designer |
| **11b** Projects: custom fields | T1109–T1113 | 11a, 7a | — |

**First increment**: 1a and 1b. PRs that change one list screen merge one at a time; each opens by rebasing on `origin/master`.
Parallel lanes: `OrganizationsList.tsx` (1b, 5a, 6a, 7a, 8) and `OrdersList.tsx` (2a, 2b, 3, 5b, 6b, 7b). Orders files are never edited in the first lane, nor organization files
in the second; 5b, 6b and 7b wait for their partner in the first lane. **Shared by both lanes**: `BT/fixtures/openapi-baseline.json`, `KIT/components/index.ts`, `KIT/components/saved-views/`, `CON/saved-list-views.ts`, the core i18n files
and `UP/`. Whoever merges second rebases, keeps both sides, and re-records *OpenAPI* and the *Pages* pin last.

---

## Slice 1 — Shared layout, own layout, organizations (US1)

### Phase 1.1 — Preference and store (PR 1a)

- [x] T101 [P] Failing cases in `CON/admin-preferences.test.ts`: a layout with a 67-character id `cf.<key>` parses; 101 ids, a duplicate id, an 81-character id and an
  empty layout are refused; a stored malformed layout is dropped on read and its neighbour kept. *Defect: a long field key blocks every write.* FR-005, FR-010
- [x] T102 `listLayouts` in `CON/admin-preferences.ts` per `contracts/admin-api.md` §1, with its bounds and default `{}`. FR-003, FR-010
- [x] T103 Failing cases in `AU/src/backend/services/admin-preference-document.test.ts`: a write for one list keeps another's; `null` forgets; 32 KiB is judged after the merge.
  *Defect: two devices lose each other's list.* FR-003, FR-004, FR-010
- [x] T104 `listLayouts` in `AU/src/backend/services/admin-preference-document.ts` and `admin-preference-service.ts` (`writeListMap`). FR-003, FR-004, FR-012
- [x] T105 One case in `BT/integration/admin_users/preferences-persistence.test.ts`: two concurrent writes for two lists both survive in the stored row. FR-003
- [x] T106 Failing cases in `AT/kit/admin-preferences-store.test.tsx`: three quick changes send the first and the last and end on the last; a failed write keeps the change and raises
  one notice; unavailable preferences answer no layout. Then `listLayouts` in `KIT/lib/admin-preferences/store.ts` and a hook in `use-admin-preference.ts`; extend the fixtures
  `AT/helpers/app-shell-preferences.tsx`, `AT/modules/tasks/tasks-fixtures.tsx`, `BT/helpers/test-actors.ts`. FR-003, FR-011

**Verification**: T101, T103 (unit), T105 (integration), T106 (UI store); also `BT/contract/admin_users/me-preferences.test.ts` and `me.test.ts`.
**Checkpoint — review** of the stored shape before the control is built.

### Phase 1.2 — The control (PR 1a)

- [x] T107 [P] Failing `AT/kit/kit-list-layout-resolve.test.ts` (the kit has no test runner of its own; `admin` runs the kit's tests), pure: own over built-in; nothing usable falls through; an unavailable id is not drawn and survives a change behind its
  neighbour; a hidden one does not survive; a column unknown to the layout is offered, not shown; a missing identifying column comes first; a full layout drops unavailable ids first; `hideOnMobile`
  counts in the built-in layout and not in an own one. *Defect: switching a module off and changing a column loses the entry.* FR-002, FR-005 to FR-007, FR-009
- [x] T108 `resolve-layout.ts`, `use-list-layout.ts`, `withContextualColumn` in `KIT/components/list-layout/`, exported from `KIT/components/index.ts`. Structural columns are not an input
  (research R2). FR-001, FR-002, FR-005 to FR-008
- [x] T109 Failing `AT/kit/kit-list-layout.test.tsx`: by keyboard alone hide, show, move and restore; the touch buttons do the same; each step is announced; an identifying column cannot be hidden;
  axe finds nothing. FR-001, FR-004, FR-007, FR-009
- [x] T110 `ListLayoutButton.tsx` over `ModalDialog`, `useReorderList`, `TouchReorderButtons`, `ReorderAnnouncer`; *Strings*; changesets for contracts, admin-kit, `admin_users`, core i18n; *Pages* of
  `admin_users` (layouts are remembered); *OpenAPI*. FR-001, FR-009, FR-061, FR-062

**Verification**: T107 (unit), T109 (UI).
**Checkpoint — review** of the control with the designer at 360 px.

### Phase 1.3 — Organizations (PR 1b)

- [ ] T111 Failing `AT/modules/organizations/organizations-list-layout.test.tsx`: with nothing stored the headers are today's; a stored layout is drawn in the **first** render, with no other
  before it; the name links and cannot be hidden. *Defect: an upgrade changes the screen, or the list flashes.* FR-002, FR-007, FR-011
- [ ] T112 Same file: the moderation queue draws the same stored layout, with *Waiting because* after status, last when status is hidden, and never in the dialog. FR-008, FR-013
- [ ] T113 `ORG/src/admin/pages/OrganizationsList.tsx`: columns become `LayoutColumn`s; address, city and tax ID added from fields already in the answer; `useListLayout('organizations')`,
  `ListLayoutButton`, `withContextualColumn`. FR-001, FR-024, FR-008
- [ ] T114 Failing, then passing in the same file: phone cards follow an own layout and show a chosen VAT; the built-in layout still leaves it out. FR-009
- [ ] T115 [P] *Strings* of `ORG/i18n/`. FR-061
- [ ] T116 [P] *Pages* of `organizations`: the layout and the new columns. Changeset for `organizations`. FR-062
- [ ] T117 Walk `quickstart.md` §1 on organizations, at 360 px and by keyboard. FR-009, FR-011

**Verification**: T111, T112, T114 (UI); the present files `AT/modules/organizations/organizations-list-*.test.tsx` stay green.
**Checkpoint — review**. No module of this slice can be switched off: no off-state test.

---

## Slice 2 — Orders: layout, external reference, net amount (US1, US3)

### Phase 2.1 — External reference (PR 2a, backend)

- [x] T201 Failing case in `BT/integration/orders/external-reference-list-search.test.ts`: an admin list row carries the numbers of both systems, ordered; a reference still without a number is not listed; the CSV has its
  present header. FR-045, FR-046
- [x] T202 Failing `BT/integration/orders/order-list-row-fields.test.ts`, over one order that has every new value: the keys of a row in the buyer's own history (`/api/v1/me/customer/orders`), in the customer panel
  (`/api/v1/admin/customers/:id/orders`) and from `orderListPort` are exactly today's; the admin list row, the control, has the new fields too. Each later PR adds its value to the order and its field to the control. *Defect: a new field
  reaches a buyer.* FR-051, FR-056, FR-061
- [x] T203 `externalReferences` in `adminOrderRowSchema` of `CON/orders.ts`. `OrderListRow` of the port stays as it is; the admin row is a type of its own that extends it. `OrderListService.list` gets the option `adminColumns`, **off by
  default**, passed by the admin list route only: without it no new field is read or put on a row, the export included. One batched read in `ORD/src/backend/services/order-list-service.ts`; *OpenAPI*. FR-045, FR-061

**Verification**: T201, T202 (integration); `BT/contract/orders/list-and-views.test.ts`.
**Checkpoint — review** of the backend block.

### Phase 2.2 — Layout and views (PR 2a, admin)

- [x] T204 In `CON/saved-list-views.test.ts`, failing first: a view column of 67 characters passes and one of 81 does not; a sort field keeps 64. Then the bounds in
  `CON/saved-list-views.ts` (FR-016). Failing cases in `AT/components/SavedViewsControl.test.tsx`: `onClear` is called when the view is unselected, deleted and found gone, and not when another is applied. FR-014
- [x] T205 `onClear` in `KIT/components/saved-views/SavedViewsControl.tsx`; the `view` layer in `KIT/components/list-layout/` with cases in `AT/kit/kit-list-layout-resolve.test.ts`: an unordered view is drawn in built-in order and still
  leaves a `hideOnMobile` column off the phone card, an ordered one does not (*defect: an earlier view changes on phones after the upgrade*); a
  change under a view leaves the own layout alone. FR-014, FR-015, FR-016
- [x] T206 Failing cases in `AT/modules/orders/OrdersList.saved-views.test.tsx`: a view with columns shows them and clearing brings the own layout back; a view without columns changes no column; no preference is
  written meanwhile. *Defect: opening a colleague's view overwrites my layout.* FR-014, FR-015, FR-058
- [x] T207 Failing cases in `AT/modules/orders/OrdersList.test.tsx`: with nothing stored the headers are today's; row selection and the row menu are not in the dialog and stay in place in a reordered layout; a shared or
  saved view stores no `select` (in `AT/modules/orders/OrdersList.saved-views.test.tsx`, beside the save helper). FR-002, FR-007, FR-008
- [x] T208 `ORD/src/admin/pages/OrdersList.tsx`: `COLUMN_IDS`, `DEFAULT_VISIBLE` and the `MultiSelect` picker give way to `useListLayout('orders')`; the screen draws `[select, ...layout.columns]`; the external
  reference column is added. `applyView` no longer falls back to the default set. FR-001, FR-002, FR-015, FR-040, FR-045
- [x] T209 [P] *Strings*: `ORD/i18n/`. FR-061
- [x] T210 [P] *Pages* of `orders`; the page says that a saved view draws its columns in the built-in order, and that views saved before PR 6b keep doing so; `UP/`: views without columns now keep the reader's
  layout; changesets for admin-kit, contracts, `_i18n`, `orders`. FR-062
- [ ] T211 Walk `quickstart.md` §1 on orders, at 360 px too, and §2 steps 1, 2 and 4. FR-009, FR-014

**Verification**: T204 to T207 (UI, unit); the present `AT/modules/orders/OrdersList.*.test.tsx` and `AT/components/SavedViewsControl.*.test.tsx`.
**Checkpoint — review**.

### Phase 2.3 — Net amount (PR 2b)

- [ ] T212 Failing cases in `CON/orders.test.ts`: a bound without a currency, a reversed range and a third decimal place are refused; equal bounds pass. FR-037, FR-043
- [ ] T213 Failing `BT/integration/orders/admin-list-net-amount.test.ts`: orders in two currencies on and beside each bound. Rows, total, both counts and the CSV hold the same orders; the gross range still works beside
  it; a discount does not change the amount. *Defect: 1000 of another currency slips in.* With 5b already
  in: also a net range together with a salesperson; with 3 already in: T307's case with a net range. FR-042, FR-043, FR-046
- [ ] T214 `netMin`, `netMax`, `netCurrency` and the row field `netAmount` in `CON/orders.ts`; the condition in `base`; the value only with `adminColumns`, and T202's order and control extended; *OpenAPI*. FR-042, FR-043
- [ ] T215 Measure the filter on 100 000 orders (research R8). Add `orders (currency, subtotal)` only if the bar there is met; numbers in the pull request. FR-043
- [ ] T216 Failing cases in `AT/modules/orders/OrdersList.test.tsx`: a range without a valid code, or reversed, is not sent and the field says so; the export link carries the filter; a view restores it. FR-043, FR-046
- [ ] T217 `KIT/components/amount-range/AmountRangeFilter.tsx`, two amounts that are **given** their currency; the column, the filter and beside it the order list's currency box in `OrdersList.tsx`; *Strings* with the label *Goods net, before discount*. FR-037, FR-042, FR-043, FR-061
- [ ] T218 *Pages* of `orders`: what net amount means; changesets for contracts, admin-kit, `_i18n`, `orders`. FR-062

**Verification**: T212 (unit), T202, T213 (integration), T216 (UI).
**Checkpoint — review** after T215 and after T218.

---

## Slice 3 — Orders: the source quote (US2, US3) — PR 3, own security review

The reviewer reads `research.md` R4 and R9 before Phase 3.1 starts.

### Phase 3.1 — What Quote Requests answers

- [ ] T301 `QuoteRequestSourceLookupPort` in `CON/quote-requests.ts` and, unless 5a is in, `IdCondition` in `CON/id-condition.ts`, exported from the package root, per `contracts/ports.md`. FR-054
- [ ] T302 Failing `BT/integration/quote_requests/source-lookup-port.test.ts`, a table over readers for one fragment. **Found**: an administrator with everything; with `rfqs:read` only; with `rfqs:handle` only; with setting *own* and
  `rfqs:see_all`; an excluded-set and an allowed-set scope that reach the organization. **Nothing**: setting *own* and a colleague's quote; an excluded-set and an allowed-set scope that do not reach it, with setting *everyone*; an empty
  set; neither permission; a customer; an API key; the system, also when it acts for an administrator. **Throws**: an unresolved scope. `numberCondition` and `numbersOf` agree in every row. *Defect: a reader without the right to a quote
  finds it by number.* FR-050, FR-053, FR-054
- [ ] T303 Same file: `%`, `_`, `\` and a quote mark are taken literally; any case matches; a one-letter fragment matches every visible quote, with no limit; a fragment that no quote holds gives a
  condition, not `null`. FR-044
- [ ] T304 Failing unit `QR/src/backend/services/quote-request-source-lookup.test.ts`: a permission or setting read that rejects, and a missing context, reject both methods. FR-054
- [ ] T305 `QR/src/backend/services/quote-request-source-lookup.ts` over `quoteVisibilitySql`, `orgScopeSql` and the permission reader; provided in `QR/src/backend/index.ts`. FR-050, FR-053, FR-054

**Verification**: T302, T303 (integration), T304 (unit).
**Checkpoint — security review** of the port.

### Phase 3.2 — The order list

- [ ] T306 Failing `BT/integration/orders/source-quote-hidden.test.ts`, a table over the **three reasons** a quote is hidden: setting *own*; the quote's organization out of reach while the order's is in reach; neither quote permission. For each, and for
  no search, the whole number, one digit of it, every sort, page size 1 page by page, a status and a payment filter: the request is answered twice, once with the order's source set to the hidden quote and once with it set to `null`. The two
  whole answers are equal: rows, `sourceQuote`, total, `counts` and `paymentStatusCounts`. For each reason a control reader finds the order and gets the number. *Defect: any answer gives a hidden quote away.* FR-044, FR-051, FR-052, FR-053
- [ ] T307 Same file, combined cases. **Whoever merges second writes each**, this PR or the other one: with 2b, the whole number together with a net range; with 5b, together with a salesperson, each for a hidden and a visible quote; with 7b, the
  case of T717. FR-043, FR-044, FR-052, FR-059
- [ ] T308 Same file: the CSV body, `x-export-row-count` and `x-export-truncated` for T306's searches and its three reasons; the control reader's CSV holds the order and the present columns. FR-046, FR-052
- [ ] T309 Failing case in `BT/integration/orders/order-list-port-explicit-scope.test.ts`: `orderListPort` with a visible quote's number finds nothing by it, while the admin list, the positive control, finds that
  order for the same administrator. *Defect: customer history or a picker starts searching quotes.* FR-051, FR-054
- [ ] T310 Failing unit in `ORD/src/backend/services/order-list-service.source-quote.test.ts`: a lookup that rejects fails the list; with the accessor answering `null` (module off) the list works. FR-054, FR-060
- [ ] T311 `sourceQuote` in `CON/orders.ts`; in `order-list-service.ts` the option `includeSourceQuotes`, off by default: the condition in the `or` of `q` inside `base`, a fresh raw fragment per statement. The list and export routes set
  it; `orderListPort` and `prompt-tools.ts` do not. The batched cells belong to `adminColumns`, so the list route alone gets them; T202's order and control extended. FR-044, FR-046, FR-051 to FR-053
- [ ] T312 `ORD/src/backend/index.ts`: accessor behind `effectiveState.isPresent('quote_requests')`; `ORD/src/manifest.ts`: the `degrades-without` entry; *OpenAPI*. FR-060
- [ ] T313 Off state in `BT/integration/quote_requests/off-state.test.ts`: with the module off the order list answers `sourceQuote: null` and a search by the number finds nothing; back on, it is found. FR-060
- [ ] T314 Measure the search with a one-letter and a whole number (research R8); a trigram index on `quote_requests.business_id` only if the bar is met. FR-044

**Verification**: T202, T306 to T309, T313 (integration), T310 (unit); `BT/integration/orders/external-reference-list-search.test.ts`.
**Checkpoint — security review** of the whole backend block, against research R9.

### Phase 3.3 — The screen and the documents

- [ ] T315 Failing cases in `AT/modules/orders/OrdersList.test.tsx`: the column is offered with either quote permission, and not with neither or with the module off; a layout naming it survives a change made meanwhile;
  the number links to the quote; an empty cell for `null`. FR-005, FR-040, FR-053, FR-060
- [ ] T316 The column in `OrdersList.tsx`; the search hint names quote numbers only for a reader who is offered the column; *Strings*. FR-040, FR-044, FR-061
- [ ] T317 *Pages* of `orders` and `quote_requests`: who sees a source quote, and that a hidden one reads as none; changesets for contracts, `orders`, `quote_requests`; `quickstart.md` §4. FR-062

**Verification**: T315 (UI).
**Checkpoint — review**; merge only with the security review closed.

---

## Slice 4 — Group defaults (US4)

**Deferred.** It waits for Q-16 and for staff groups of `specs/226-department-tasks/`. No tasks. See `plan.md`, *Layers the design leaves open*.

---

## Slice 5 — Account managers (US5, US3)

### Phase 5.1 — The rule (PR 5a, backend)

- [ ] T501 `OrganizationAccountManagersPort` and `AccountManagers` in `CON/organizations.ts` and, unless 3 is in, `IdCondition` in `CON/id-condition.ts`, exported from the package root, per `contracts/ports.md`. FR-025
- [ ] T502 Failing `BT/integration/organizations/account-managers.test.ts`, over a tree of three levels: own managers win over the parent's; none takes the nearest above, marked; two are named in name order; a deactivated one is named; an
  organization with an unreadable path gives only its own. For a representative **without** roll-up whose branch lies under a head office of somebody else, that head office is skipped and a reachable one above it is used; with
  nothing reachable: none. *Defect: a manager out of reach is named.* A deleted organization has no entry, and one above is skipped by the walk. FR-025, FR-057
- [ ] T503 Same file, the caller: a customer, an API key and the system, also acting for an administrator, get nothing from all three methods; a missing context and an unresolved scope throw; for an administrator, the control, all three answer. FR-055, FR-057
- [ ] T504 Same file: for every organization and reader above, `condition` finds an organization by a manager exactly when `managersOf` names them, and by *unassigned* exactly when it names nobody. A deleted organization is found as *unassigned* and by no manager, as its cell is empty. *Defect: orders of a deleted organization vanish from both choices.* FR-025
- [ ] T505 Same file: 10 and 200 organizations take the same number of statements. FR-026
- [ ] T506 `ORG/src/backend/services/account-managers.ts` (`effectiveManagersSql`, the port), provided in `ORG/src/backend/index.ts`; names through `adminUserReadPort.findByIds`. FR-025, FR-026
- [ ] T507 Failing case in `BT/contract/organizations/sales-reps-reach.contract.test.ts`: a reader with `customers:read` alone gets `accountManagers` on the list, id and name only, and `/sales-reps` still answers `403`. Then the
  row field in `ORG/src/backend/routes.admin.ts`; *OpenAPI*. FR-024, FR-056

**Verification**: T502 to T505 (integration), T507 (contract).
**Checkpoint — security review** of the reach rule.

### Phase 5.2 — Organizations (PR 5a, admin)

- [ ] T508 Failing case in `AT/modules/organizations/organizations-list-layout.test.tsx`: the column is off at first; both names and the word *inherited* are readable text. FR-024, FR-025
- [ ] T509 `KIT/components/account-managers/AccountManagersCell.tsx`; the column in `OrganizationsList.tsx`; *Strings*. FR-024, FR-061
- [ ] T510 *Pages* of `organizations` (whose managers show, and to whom); `UP/`: managers are now visible to everybody who may open the list; changesets for contracts, admin-kit, `_i18n`, `organizations`. FR-056, FR-062

**Verification**: T508 (UI).
**Checkpoint — review**.

### Phase 5.3 — Orders (PR 5b)

- [ ] T511 Failing `BT/integration/orders/admin-list-salesperson.test.ts`: by a manager, by two, by *nobody*, by both kinds; rows, total, both counts and CSV agree; an inherited manager finds the
  branch's order. With 2b already in: also together with a net range; with 3 already in: T307's case with a salesperson. FR-041, FR-043, FR-046
- [ ] T512 Same file: a representative asks for a colleague who manages only organizations out of reach: no row; `GET …/orders/salespeople` does not name that colleague and names one who shares an organization. Somebody assigned only to a deleted
  organization is not offered, and that organization's orders are found by *nobody* and not by them; a deactivated manager is offered. FR-055, FR-058
- [ ] T513 [P] Failing cases in `CON/orders.test.ts`: a `salespersonId` that is no uuid and a 51st value are refused; 50 pass. FR-043
- [ ] T514 Failing case in `BT/contract/orders/list-and-views.test.ts`: the options answer needs `orders:read` and nothing more; `403` without. FR-055, FR-056
- [ ] T515 `salespersonId` (uuid, at most 50), `salespersonUnassigned` and the row field `salespeople` in `CON/orders.ts`; the condition in `base`, where `null` matches no row (first a failing unit beside the service: a port answering `null` gives an empty list and total 0. *Defect: a dropped filter answers every order.*); an organization the port has no entry for gives `{ managers: [], inherited: false }`; cells only with `adminColumns`, and T202's order and control extended; the options route before `/:id` in `ORD/src/backend/routes.ts`; *OpenAPI*. FR-041, FR-043, FR-055
- [ ] T516 Measure the filter on 10 000 organizations and 100 000 orders. Over the bar: rewrite the condition to start from the chosen managers' organizations (research R8), with T504 as the proof. FR-026

**Verification**: T202, T511, T512 (integration), T513 (unit), T514 (contract).
**Checkpoint — review** by security and database.

### Phase 5.4 — The order screen (PR 5b)

- [ ] T517 Failing cases in `AT/modules/orders/OrdersList.test.tsx`: the filter sends ids and *nobody*; a loaded view with an id that is not an option says *unavailable*, still sends it, and can be cleared; a failed options read leaves the list
  working. FR-043, FR-058
- [ ] T518 `KIT/components/salesperson-filter/SalespersonFilter.tsx`, which is given its options and value and knows no endpoint, so slice 9 uses it too; column and filter in `OrdersList.tsx`; saved-view state carries the filter. FR-040, FR-041, FR-043
- [ ] T519 [P] *Strings* of `ORD/i18n/` and the kit. FR-061
- [ ] T520 [P] *Pages* of `orders`: *salesperson* is the organization's managers at the time of reading; `UP/`; changesets for contracts, admin-kit, `_i18n`, `orders`. FR-056, FR-062

**Verification**: T517 (UI).
**Checkpoint — review**.

---

## Slice 6 — Saved views on organizations, and kept order (US5, US1)

### Phase 6.1 — Contract and storage (PR 6a, backend)

- [ ] T601 The optional `columnsOrdered` as a shared schema part in `CON/saved-list-views.ts`; only the lists of this feature take it. FR-016
- [ ] T602 Organization view schemas and the code `ORGANIZATION_SAVED_VIEW_NAME_TAKEN` in `CON/organizations.ts`. FR-016, FR-017
- [ ] T603 Migration `--module organizations --name organization_list_saved_views` per `data-model.md` §2, with the entity `ORG/src/backend/entities/organization-list-saved-view.entity.ts`. FR-017
- [ ] T604 An `organizations` adapter in `BT/integration/saved-list-views/rules-parity.test.ts`, failing first: the shared table of rules, owners and names. No second test repeats it. FR-017
- [ ] T605 Failing case in `BT/contract/organizations/organization-list-views.contract.test.ts` (new: no present file boots these routes): created and read back with `columnsOrdered`; `403` without `customers:read`; `list-views` is not taken for an
  organization id. FR-016, FR-017
- [ ] T606 `ORG/src/backend/services/organization-list-view-service.ts` and `saved-view-actor.ts` after the orders ones, routes in `ORG/src/backend/routes.admin.ts`, wiring; *OpenAPI*. FR-017

**Verification**: T604 (integration), T605 (contract); `BT/contract/saved-list-views/item-id-edges.test.ts` gets the new route's row.
**Checkpoint — review** of the backend block.

### Phase 6.2 — The control and the screen (PR 6a, admin)

- [ ] T607 Failing cases in `AT/components/SavedViewsControl.test.tsx`: `columnsOrdered` is sent only when `current` holds it; a list that does not set it sends the same body as before. *Defect: another list's create starts to fail or changes.* FR-016
- [ ] T608 The optional field in `KIT/components/saved-views/` (`SavedViewsControl.tsx`, `saved-views-api.ts`). FR-016
- [ ] T609 Failing `AT/modules/organizations/organizations-list-saved-views.test.tsx`: a view restores status, search, custom-field filters and columns in the saved order; clearing brings the own layout back. FR-014 to FR-017
- [ ] T610 `SavedViewsControl` in `OrganizationsList.tsx`, not on the moderation queue, whose status is fixed; *Strings*. FR-013, FR-017, FR-061
- [ ] T611 *Pages* of `organizations`; changesets for contracts, admin-kit, `organizations`. FR-062

**Verification**: T607, T609 (UI).
**Checkpoint — review**.

### Phase 6.3 — Orders (PR 6b)

- [ ] T612 Failing cases in `BT/contract/orders/list-and-views.test.ts`: created without the mark reads `false`; with it `true`; an update of the columns without it sets `false`; an update of the name leaves it. FR-016
- [ ] T613 Migration `--module orders --name order_list_saved_views_columns_ordered`; entity, `CON/orders.ts`, `order-list-view-service.ts`; *OpenAPI*. FR-016
- [ ] T614 Failing case in `AT/modules/orders/OrdersList.saved-views.test.tsx`: an earlier view stored in click order draws the built-in order; a new one draws its own. *Defect: an upgrade reorders everybody's views.* FR-016
- [ ] T615 `OrdersList.tsx` sends and reads the mark. FR-016
- [ ] T616 *Pages* of `orders`: a view saved from now on keeps its order, an earlier one keeps the built-in order; changesets for contracts, `orders`; walk `quickstart.md` §2 step 3. FR-016, FR-062

**Verification**: T612 (contract), T614 (UI).
**Checkpoint — review**.

---

## Slice 7 — Custom fields as columns (US6)

### Phase 7.1 — The option (PR 7a, backend)

- [ ] T701 `listColumn` on the definition schemas, `CustomFieldListColumn` and `CustomFieldListColumnPort` in `CON/custom-fields.ts`. FR-028
- [ ] T702 Failing cases in `CF/src/backend/services/custom-field-registry.test.ts`: the option is offered for `organization` and refused for `order` (until 7b) and `page_builder`. FR-028
- [ ] T703 Migration `--module custom_fields --name definition_list_column`; entity; registry marker for `organization`. FR-028
- [ ] T704 Failing cases in `BT/integration/custom_fields/list-filter-option.test.ts`, extended to a table over both options: stored, kept by an update that does not name it, independent of the filter option, in the audit entry, restored by undo. FR-028
- [ ] T705 The option in `custom-field-definition-apply.ts`, `custom-field-definition.service.ts`, `commands/definition-commands.ts`, `routes.admin.ts` and wherever a definition is copied, exported or imported with `list_filter`
  (`grep -rn listFilter CF/src`). FR-028
- [ ] T706 Failing `CF/src/backend/services/custom-field-list-column.service.test.ts`: `hidden` is not offered, `read` and `edit` are; a type without the marker, or of an absent owner, offers none. Then the service and port. FR-029, FR-030
- [ ] T707 Failing case in `BT/contract/organizations/custom-field-filters.contract.test.ts`: once a field is marked, `GET …/organizations/custom-field-columns` returns it, and not an unmarked one; the route needs both permissions; then the route; *OpenAPI*. FR-030

**Verification**: T702, T706 (unit), T704 (integration), T707 (contract).
**Checkpoint — review** of the backend block.

### Phase 7.2 — The form and organizations (PR 7a, admin)

- [ ] T708 Failing `AT/kit/kit-custom-field-cell.test.tsx`: a choice shows its label, a date, a number and yes/no their form, each in the reader's language; a value of a removed choice shows as stored; long text opens by keyboard; no value shows the usual dash. FR-031
- [ ] T709 `KIT/components/custom-field-values/CustomFieldCell.tsx` and `useCustomFieldColumns` beside `useCustomFieldListFilterFields`. FR-031
- [ ] T710 Failing case in `AT/modules/custom_fields/CustomFieldsPage.list-filter.test.tsx`: the switch is there for an organization field and not for a page builder field or another type. Then `DefinitionBehaviourFields.tsx`,
  `definition-draft.ts`; the hint says that it is not access control, and that a carried value is the order's own. FR-028, FR-029, FR-059
- [ ] T711 Failing cases in `AT/modules/organizations/organizations-list-layout.test.tsx`: offered, not shown; without `custom_fields:read` neither asked for nor offered; with a stored `cf.` id the table waits for the labels instead of drawing
  twice; when that read fails the list opens without the column and a change keeps the id; mark gone and back brings the column back in its place. FR-005, FR-006, FR-011, FR-029, FR-030
- [ ] T712 The columns in `OrganizationsList.tsx`. FR-030, FR-031
- [ ] T713 [P] *Strings* of `CF/i18n/` and the kit. FR-061
- [ ] T714 [P] *Pages* of `custom_fields` (the option, `hidden` is not protection, a carried value, how an outside system fills a read-only field) and `organizations`; changesets for contracts, admin-kit, `_i18n`, `custom_fields`, `organizations`.
  FR-032, FR-033, FR-059, FR-062

**Verification**: T708, T710, T711 (UI).
**Checkpoint — review**.

### Phase 7.3 — Orders (PR 7b)

- [ ] T715 Failing cases in `BT/contract/orders/custom-field-filters.test.ts`: a row holds the offered field's value and not that of an unmarked field, nor of a marked one whose admin access is
  `hidden`, both of which have a value; without `custom_fields:read` the row has no `customFieldValues`; the columns route needs both permissions.
  *Defect: the row carries fields the list does not offer.* FR-029, FR-030
- [ ] T716 Registry marker for `order`; `customFieldValues` in `CON/orders.ts`; values of offered fields in `order-list-service.ts`, only with `adminColumns` and when the route found the permission; the route; T202's order and
  control extended; *OpenAPI*. Extend T702's table. FR-028, FR-030
- [ ] T717 Failing case in `BT/integration/orders/source-quote-hidden.test.ts`: a value carried from a hidden quote is on the order's row as its own, and `sourceQuote` is still `null`. If slice 3 is not in yet, PR 3 writes it
  with T307. FR-051, FR-059
- [ ] T718 The columns in `OrdersList.tsx`, with one case in `AT/modules/orders/OrdersList.custom-field-filters.test.tsx`: offered and shown from the row. FR-030, FR-031
- [ ] T719 [P] *Strings*. FR-061
- [ ] T720 [P] *Pages* of `orders`; changesets for contracts, `custom_fields`, `orders`. FR-062

**Verification**: T715 (contract), T202, T717 (integration), T718 (UI).
**Checkpoint — review**.

---

## Slice 8 — Head office and branch (US5) — PR 8

### Phase 8.1 — Backend

- [ ] T801 Failing `BT/integration/organizations/hierarchy-marker.test.ts`: a root with a branch in reach is a head office; a root whose only branch is out of reach is nothing; a middle one is a branch; a branch names its direct parent; with the
  parent out of reach `parent` is `null`, `parentOutOfReach` is true and the role is `branch`; 10 and 100 rows take the same number of statements. *Defect: a branch of a hidden parent reads as a root.* FR-026, FR-027, FR-057
- [ ] T802 `hierarchy` in `CON/organizations.ts`; `ORG/src/backend/services/hierarchy-marker.ts` (two reads: parents in reach, page rows with a child in reach); the row in `routes.admin.ts` (`serializeOrg`); *OpenAPI*. FR-026, FR-027, FR-057

**Verification**: T801 (integration); `BT/contract/organizations/admin-organization-reach.contract.test.ts`.
**Checkpoint — security review**.

### Phase 8.2 — Admin

- [ ] T803 Failing case in `AT/modules/organizations/organizations-list-layout.test.tsx`: *Branch of* with a name, *Branch* without one, *Head office*, nothing. FR-024, FR-027
- [ ] T804 The column in `OrganizationsList.tsx`. FR-024, FR-027
- [ ] T805 [P] *Strings*. FR-061
- [ ] T806 [P] *Pages*: `ORG/docs/organizations.md`, `organization-hierarchy.md`; changesets for contracts, `organizations`. FR-062

**Verification**: T803 (UI).
**Checkpoint — review**.

---

## Slice 9 — Quote requests: layout, columns, filters (US1, US6, US7)

Starts when issue #3659 and the filter PR of `specs/225-quote-decline-reasons/` are on `master`.

### Phase 9.1 — Layout, created, salesperson, sort (PR 9a)

- [ ] T901 **Re-check**: read the then-current `QR/src/admin/pages/RfqList.tsx`, `rfq-admin-service.ts` (`listAll`), `CON/quote-requests.ts`, and what the screens PR of `specs/208-quote-line-editing/` touches. List what differs from
  `contracts/admin-api.md` §5, the column table and the tasks of slices 9 and 10. Note the helper that turns days into bounds in the reporting time zone. FR-034 to FR-039
- [ ] T902 An **architect** corrects the contracts, plan and tasks of slices 9 and 10 from T901; a fresh `speckit.analyze` runs. **T903 does not start before it is clean.** FR-034 to FR-039
- [ ] T903 Failing cases in `BT/contract/quote_requests/admin-list-paging.test.ts`: by created in both directions with equal times, page size 1, every quote once; the row names the assignee, a deactivated one too, and `null` for none. FR-034, FR-035
- [ ] T904 `createdAt` sorts and `assignee` in `CON/quote-requests.ts` and `rfq-admin-service.ts`, names in one read; *OpenAPI*. FR-034, FR-035
- [ ] T905 Failing case in `BT/contract/quote_requests/list-views.test.ts` for the mark, as T612; migration `--module quote_requests --name quote_request_list_saved_views_columns_ordered`; entity, schema, service. FR-016
- [ ] T906 Measure the created sort on 50 000 quotes; `quote_requests (created_at, id)` only if the bar is met. FR-034

**Verification**: T903, T905 (contract).
**Checkpoint — review** of the backend block.

- [ ] T907 Failing cases in `AT/modules/quote_requests/RfqList.saved-views.test.tsx`: today's headers with nothing stored; an earlier view in built-in order; a view leaves the own layout alone, also for a reader who may only apply views. FR-002, FR-014 to FR-016
- [ ] T908 `useListLayout('quote-requests')`, both columns and the sort in `RfqList.tsx`; walk `quickstart.md` §1 on quotes, at 360 px and by keyboard. FR-001, FR-009, FR-034, FR-035
- [ ] T909 [P] *Strings*. FR-061
- [ ] T910 [P] *Pages* of `quote_requests`: *salesperson* is the assignee; changesets for contracts, `quote_requests`. FR-062

**Verification**: T907 (UI). The list and view routes already have their off-state case in `BT/integration/quote_requests/off-state.test.ts`; this PR adds no route.
**Checkpoint — review**.

### Phase 9.2 — Filters (PR 9b)

- [ ] T911 Failing `BT/integration/quote_requests/list-sales-filters.test.ts`, amount: on and beside each bound; a quote with no price is not in a range from 0, one of 0.00 is; a partly priced one is judged by the amount its row shows; another
  currency is out; no currency is `400`. *Defect: the sort's `coalesce` makes priceless quotes match.* FR-036, FR-037
- [ ] T912 Same file, created: a quote made at 23:30 and one at 00:30 of the reporting zone, over a clock change; both end days included; UTC with `analytics` off. FR-036
- [ ] T913 Same file, salesperson: by one, two, a deactivated one, *nobody*; all filters together; total equals rows. Setting *own*: a filter by a colleague of hidden quotes gives no row and total 0, and `GET …/assignees` does not name them, but names one of a visible quote, deactivated or not. FR-036, FR-050, FR-055
- [ ] T914 Same file, setting *everyone*: for an excluded-set and an allowed-set reader, somebody assigned only to quotes out of reach is not in `/assignees` and filters to nothing; one assigned to a quote in reach is offered. FR-050, FR-055
- [ ] T915 Failing cases: in `BT/contract/quote_requests/admin-list-paging.test.ts`, `GET …/assignees` is `403` with neither quote permission, answers with either, and is not read as a quote id; in `CON/quote-requests.test.ts`, an `assigneeId` that is
  no uuid, a 51st value, and reversed amount and created ranges are refused. FR-036, FR-037, FR-055
- [ ] T916 The parameters (`assigneeId` uuid, at most 50) in `CON/quote-requests.ts`; conditions in the `and` list of `listAll` after `quoteVisibilityWhere`; the sum without `coalesce`; the zone helper found in T901; the options route behind the list's own permission, through its reach and visibility, registered before `/:id`;
  its row in the route table of `BT/integration/quote_requests/off-state.test.ts`; *OpenAPI*. FR-036, FR-037, FR-050, FR-055, FR-060
- [ ] T917 Measure assignee and amount filters (research R8); add only what meets the bar. FR-036

**Verification**: T911 to T913, T914, the off-state file (integration), T915 (contract, unit).
**Checkpoint — review** by security and database.

- [ ] T918 Failing `AT/modules/quote_requests/RfqList.sales-filters.test.tsx`: the range uses the list's one currency box and is not sent without it or when reversed; an unknown salesperson in a shared view reads *unavailable*; a view restores all three. FR-036, FR-037, FR-058
- [ ] T919 The filters in `RfqList.tsx` with `AmountRangeFilter` of 2b, given the list's currency filter, and `SalespersonFilter` of 5b. FR-036, FR-037
- [ ] T920 [P] *Strings*. FR-061
- [ ] T921 [P] *Pages* of `quote_requests`: what net amount and salesperson mean here; changesets for contracts, `quote_requests`. FR-062

**Verification**: T918 (UI).
**Checkpoint — review**.

### Phase 9.3 — Custom fields (PR 9c)

- [ ] T922 Failing cases in `BT/contract/quote_requests/custom-field-filters.test.ts`, as T715. FR-029, FR-030
- [ ] T923 Registry marker for `quote_request` (extend T702's table), values of offered fields in `listAll`, the route and its row in the route table of `BT/integration/quote_requests/off-state.test.ts`; *OpenAPI*. FR-028, FR-030, FR-060
- [ ] T924 The columns in `RfqList.tsx`, one case in `AT/modules/quote_requests/RfqList.custom-field-filters.test.tsx`. FR-030, FR-031
- [ ] T925 [P] *Strings*. FR-061
- [ ] T926 [P] *Pages* of `quote_requests`: a quote's subject as a custom field; changesets for contracts, `custom_fields`, `quote_requests`. FR-032, FR-062

**Verification**: T922 (contract), the off-state file (integration), T924 (UI).
**Checkpoint — review**.

---

## Slice 10 — Quote requests: product search (US7) — PR 10

### Phase 10.1 — What the catalogue answers

- [ ] T1001 `CatalogProductFragmentPort` in `CON/catalog.ts`. FR-039
- [ ] T1002 Failing `BT/integration/catalog/product-fragment-port.test.ts`: a part of a code and of a name, any case; a variant's code is in `variants` and never puts its product in `products`; a deleted product by its last code; a fragment that spans the end
  of a name and the start of a code finds nothing; `%` and `_` literal. FR-039
- [ ] T1003 `CAT/src/backend/services/catalog-product-fragment.ts`, provided in `CAT/src/backend/index.ts`: candidates by `admin_search_key`, confirmed by `admin_name_key` or `lower(sku)`; variants by `lower(sku)`. FR-039

**Verification**: T1002 (integration).

### Phase 10.2 — The search

- [ ] T1004 Failing `BT/integration/quote_requests/list-product-search.test.ts`: quotes with A, A+B, A+B+C and terms A and B give the last two, three terms only the last; one line may hold two terms; a variant's code finds its line and not
  another variant's; a stored name finds a line whose product was renamed or deleted; a stored variant label finds its line. FR-038, FR-039
- [ ] T1005 Same file, setting *own*: a hidden quote with the product changes neither rows nor total; a reader with `rfqs:see_all` gets it. A line of a product outside the reader's product visibility on a visible quote is found. FR-050
- [ ] T1006 `product` in `CON/quote-requests.ts` with cases in `CON/quote-requests.test.ts` (a fourth term and 101 characters refused, empty ones dropped); one `exists` per term in `listAll`; *OpenAPI*. FR-038, FR-039
- [ ] T1007 Measure one common letter, one code and three terms on 250 000 lines; `quote_request_items (product_id)` or a trigram on `product_name` only if the bar is met. FR-038

**Verification**: T1004, T1005 (integration), T1006 (unit).
**Checkpoint — review** by security and database.

### Phase 10.3 — The screen

- [ ] T1008 Failing `AT/modules/quote_requests/RfqList.product-search.test.tsx`: up to three terms are added and removed by keyboard with focus kept; each is sent; the text search stays apart; a view restores them. FR-038
- [ ] T1009 The control in `RfqList.tsx`. FR-038
- [ ] T1010 [P] *Strings*. FR-061
- [ ] T1011 [P] *Pages* of `quote_requests`: what a term matches; changesets for contracts, `catalog`, `quote_requests`. FR-062

**Verification**: T1008 (UI). No new route, so no new off-state case: the list route already has one.
**Checkpoint — review**.

---

## Slice 11 — Projects (US8, US1, US6)

Starts when the computed-value PR of `specs/223-project-value-and-parties/` is on `master`.

### Phase 11.1 — Layout and views (PR 11a)

- [ ] T1101 **Re-check**: read the then-current `PRJ/src/admin/pages/ProjectsList.tsx`, `PRJ/src/admin/lib/list-filters.ts`, `CON/projects.ts`, the list's page-size id and how 223 answers an unavailable value and sorts by it. List what differs from `contracts/`, `data-model.md` §3 and the
  tasks below. FR-047, FR-048
- [ ] T1102 An **architect** corrects the contracts, data model and tasks of slice 11 from T1101; a fresh `speckit.analyze` runs. **T1103 does not start before it is clean.** FR-047, FR-048
- [ ] T1103 Failing cases in `BT/integration/projects/saved-views.test.ts`: a view keeps columns and the mark; an earlier one names no columns. FR-015, FR-016
- [ ] T1104 Migration `--module projects --name project_list_saved_views_columns` (`visible_columns` **and** `columns_ordered`); entity, `CON/projects.ts`, `project-list-view-service.ts`; *OpenAPI*. FR-016, FR-047

**Verification**: T1103 (integration).
**Checkpoint — review** of the backend block.

- [ ] T1105 Failing cases in `AT/modules/projects/ProjectsList.test.tsx`: today's headers with nothing stored; the title links; number and title cannot be hidden; an unavailable value says so in a reordered layout. FR-002, FR-007, FR-048
- [ ] T1106 `useListLayout('projects-list')`, the title link and the view layer in `ProjectsList.tsx`, with one case in `ProjectsList.saved-views.test.tsx`: the columns are not part of the address, and clearing the view brings the layout back. FR-001, FR-007, FR-014, FR-047
- [ ] T1107 Only if 223 left the list sorting by the raw stored amount: failing case in `BT/integration/projects/list-sort.test.ts` that an unavailable value's place tells nothing, then the sort. FR-048
- [ ] T1108 *Strings*; *Pages* of `projects`, which also say that a region is a project custom field; changesets for contracts, `projects`; walk `quickstart.md` §1 on projects, at 360 px and by keyboard. FR-009, FR-049, FR-061, FR-062

**Verification**: T1105, T1106 (UI), T1107 (integration). The list and view routes already have their off-state case in `BT/integration/projects/off-state.test.ts`; this PR adds no route.
**Checkpoint — review**.

### Phase 11.2 — Custom fields (PR 11b)

- [ ] T1109 Failing cases in a present contract or integration file of the project list, chosen in T1101, as T715; also: another answer that uses `ProjectSummarySchema` carries no `customFieldValues`. FR-029, FR-030
- [ ] T1110 Registry marker for `project` (extend T702's table), values of offered fields in the list service, the route and its row in the route table of `BT/integration/projects/off-state.test.ts`; *OpenAPI*. FR-028, FR-030, FR-047, FR-060
- [ ] T1111 The columns in `ProjectsList.tsx`, one case in `AT/modules/projects/ProjectsList.custom-field-filters.test.tsx`. FR-030, FR-031, FR-047
- [ ] T1112 [P] *Strings*. FR-061
- [ ] T1113 [P] *Pages* of `projects`; changesets for contracts, `custom_fields`, `projects`. FR-062

**Verification**: T1109 (contract or integration), the off-state file (integration), T1111 (UI).
**Checkpoint — review**.

---

## Coverage

| Requirement | Tasks |
| --- | --- |
| FR-001 | T108, T109, T110, T113, T208, T908, T1106 |
| FR-002 | T107, T108, T111, T207, T208, T907, T1105 |
| FR-003 | T102, T103, T104, T105, T106 |
| FR-004 | T103, T104, T109 |
| FR-005 | T101, T107, T108, T315, T711 |
| FR-006 | T107, T108, T711 |
| FR-007 | T107, T108, T109, T111, T207, T1105, T1106 |
| FR-008 | T108, T112, T113, T207 |
| FR-009 | T107, T109, T110, T114, T117, T211, T908, T1108 |
| FR-010 | T101, T102, T103 |
| FR-011 | T106, T111, T117, T711 |
| FR-012 | T104 |
| FR-013 | T112, T610 |
| FR-014 | T204, T205, T206, T211, T609, T907, T1106 |
| FR-015 | T205, T206, T208, T609, T907, T1103 |
| FR-016 | T204, T205, T601, T602, T605, T607, T608, T609, T612, T613, T614, T615, T616, T905, T907, T1103, T1104 |
| FR-017 | T602, T603, T604, T605, T606, T609, T610 |
| FR-024 | T113, T507, T508, T509, T803, T804 |
| FR-025 | T501, T502, T504, T506, T508 |
| FR-026 | T505, T506, T516, T801, T802 |
| FR-027 | T801, T802, T803, T804 |
| FR-028 | T701, T702, T703, T704, T705, T710, T716, T923, T1110 |
| FR-029 | T706, T710, T711, T715, T922, T1109 |
| FR-030 | T706, T707, T711, T712, T715, T716, T718, T922, T923, T924, T1109, T1110, T1111 |
| FR-031 | T708, T709, T712, T718, T924, T1111 |
| FR-032 | T714, T926 |
| FR-033 | T714 |
| FR-034 | T901, T902, T903, T904, T906, T908 |
| FR-035 | T901, T902, T903, T904, T908 |
| FR-036 | T901, T902, T911, T912, T913, T915, T916, T917, T918, T919 |
| FR-037 | T212, T217, T901, T902, T911, T915, T916, T918, T919 |
| FR-038 | T901, T902, T1004, T1006, T1007, T1008, T1009 |
| FR-039 | T901, T902, T1001, T1002, T1003, T1004, T1006 |
| FR-040 | T208, T315, T316, T518 |
| FR-041 | T511, T515, T518 |
| FR-042 | T213, T214, T217 |
| FR-043 | T212, T213, T214, T215, T216, T217, T307, T511, T513, T515, T517, T518 |
| FR-044 | T303, T306, T307, T311, T314, T316 |
| FR-045 | T201, T203, T208 |
| FR-046 | T201, T213, T216, T308, T311, T511 |
| FR-047 | T1101, T1102, T1104, T1106, T1110, T1111 |
| FR-048 | T1101, T1102, T1105, T1107 |
| FR-049 | T1108 |
| FR-050 | T302, T305, T913, T914, T916, T1005 |
| FR-051 | T202, T306, T309, T311, T717 |
| FR-052 | T306, T307, T308, T311 |
| FR-053 | T302, T305, T306, T311, T315 |
| FR-054 | T301, T302, T304, T305, T309, T310 |
| FR-055 | T503, T512, T514, T515, T913, T914, T915, T916 |
| FR-056 | T202, T507, T510, T514, T520 |
| FR-057 | T502, T503, T801, T802 |
| FR-058 | T206, T512, T517, T918 |
| FR-059 | T307, T710, T714, T717 |
| FR-060 | T310, T312, T313, T315, T916, T923, T1110 |
| FR-061 | T110, T115, T202, T203, T209, T217, T316, T509, T519, T610, T713, T719, T805, T909, T920, T925, T1010, T1108, T1112 |
| FR-062 | T110, T116, T210, T218, T317, T510, T520, T611, T616, T714, T720, T806, T910, T921, T926, T1011, T1108, T1113 |
| FR-018 to FR-023, FR-063, FR-064 | **Deferred** with slice 4 |

| Criterion | Proven by |
| --- | --- |
| SC-001 | T105, T106, T111, T207, T907, T1105; by hand T117, T211, T908, T1108 |
| SC-002 | T306, T307, T308, T717 |
| SC-003 | T111, T207, T614, T907, T1103, T1105 |
| SC-004 | T109, T114; by hand T117, T211, T908, T1108 |
| SC-005 | T505 |
| SC-006 | T704, T707, T711, T718, T924, T1111 |
| SC-007 | T1004, T1005 |

User story 4 is deferred. FR-023 and FR-033 ask nothing of core but its absence: FR-033 is met by documentation (T714).

FR-060: the lists and saved views of both modules already stand in the off-state route tables of `BT/integration/quote_requests/off-state.test.ts` and `BT/integration/projects/off-state.test.ts`. Stored layouts survive because nothing reads or
rewrites them when a module goes off; T107 and T315 prove that an unavailable column's entry is kept.
