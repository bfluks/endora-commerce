# Implementation Plan: List layouts, and the columns, search and filters a sales team needs

**Branch**: `feat/227-list-layouts` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)
**Input**: `spec.md` with the owner's answers of 2026-12-30. Q-16 is open and holds slice 4 only.

## Summary

The organization, order, quote request and project lists get one layout control from the Admin UI kit. A layout is an ordered list of column ids,
kept as an administrator preference. On top of it come the columns, filters and searches of the spec. Three questions belong to another module than the
list that asks them (which quotes may this reader find, who looks after an organization, which lines hold a product); each is answered by its owner
through a small port that hands over a **condition**, never a cut list of ids. That is what keeps a hidden quote hidden in rows, totals, counts and CSV alike.

Ten of eleven slices are planned here, in 18 pull requests. Slice 4 is deferred.

## Technical Context

- **Stack**: as the repository. TypeScript strict, Fastify, MikroORM on PostgreSQL, Zod, React 19, `@endora-commerce/admin-kit`.
- **New runtime dependency**: none.
- **Storage**: one new table, five new columns, in five migrations ([data-model.md](./data-model.md)). Indexes only after a measurement (research R8).
- **New permission**: none. The one of FR-020 belongs to slice 4.
- **New ports**: four ([contracts/ports.md](./contracts/ports.md)). No existing port changes.
- **Testing**: Vitest. Contract and integration suites do not run on a pull request, so each PR runs its own locally, one file at a time.
- **Scale**: the constitution's targets are hundreds of orders and of quotes a month. The plan measures far above them, on 100 000 orders, 50 000 quotes and
  10 000 organizations, with pages of at most 200 rows.
- **Constraints**: no read per row; no read per order added to the counts; 360 px; WCAG 2.2 AA; built-in layouts unchanged.

## Constitution Check

| Principle | How it is met | Verdict |
| --- | --- | --- |
| I Modular architecture | Each rule stays with its owner and crosses through a published port. A condition is SQL its owner writes over its own tables; `CustomFieldListFilterPort.condition` is the precedent | Pass |
| II API first | Schemas first in every slice. All changes are additive | Pass |
| III TDD | A failing test comes before the code it proves | Pass |
| IV YAGNI | No dependency. No layer, parameter or type for slice 4 | Pass |
| VI, VIII | Names and documents in English | Pass |
| IX UI reuse | One kit control over `useReorderList`, `TouchReorderButtons`, `ModalDialog` | Pass |
| XI Tenant isolation | Reach first, then quote visibility. Fail closed. Layouts and views are per administrator, not organization data | Pass, security review on slice 3 |
| XIII Command Bus | Definition changes keep their Commands. Preferences and saved presets are exempt, as 164 and 147 are | Pass |
| XIV Extensibility | Deployment columns are custom fields | Pass |
| XV Untouched core | No external system is named; an instance writes its value into a read-only field | Pass |
| XVI Command palette | No new page | Not touched |
| Performance targets | Order and quote volumes are well inside the measured sizes. Product search over quotes is held to the 200 ms of the constitution's search target | Pass, to be shown in T1007 |
| XVII Module off | `quote_requests` off: no port call, no column. `projects` off: its list is gone. Slice 3 has an off-state test of its own; the new routes of 9b, 9c and 11b join the existing off-state route tables, which already hold the lists and views | Pass |

**Verdict: PASS**, before and after design. No entry in *Complexity Tracking*.

## Project Structure

```text
specs/227-list-layouts/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md, tasks.md
└── contracts/  admin-api.md, admin-ui.md, ports.md
```

```text
packages/contracts/src/
├── admin-preferences.ts          listLayouts                                       1a
├── orders.ts                     parameters, row fields, order mark                2a 2b 3 5b 6b 7b
├── organizations.ts              row fields, managers port, views                  5a 6a 8
├── saved-list-views.ts           column bounds (2a), columnsOrdered (6a)           2a 6a
├── custom-fields.ts              listColumn, column port                           7a
├── id-condition.ts (NEW)         the shared condition type                         3 or 5a
├── quote-requests.ts             source lookup port; parameters and row fields     3 9a–9c 10
├── catalog.ts                    fragment port                                     10
└── projects.ts                   row field, view columns                           11a 11b
packages/admin-kit/src/
├── lib/admin-preferences/        listLayouts in the store, a hook                  1a
└── components/list-layout/ (NEW 1a), saved-views/ (2a 6a), account-managers/ (NEW 5a),
    amount-range/ (NEW 2b), salesperson-filter/ (NEW 5b), custom-field-values/CustomFieldCell.tsx (NEW 7a)
packages/modules/admin_users/src/backend/services/   preference document and service   1a
packages/modules/organizations/src/
├── backend/routes.admin.ts, services/account-managers.ts (NEW 5a), services/hierarchy-marker.ts (NEW 8),
│   services/organization-list-view-service.ts + entity + saved-view-actor.ts (NEW 6a)
└── admin/pages/OrganizationsList.tsx                                               1b 5a 6a 7a 8
packages/modules/orders/src/
├── backend/services/order-list-service.ts, order-export-service.ts, order-list-view-service.ts, routes.ts, index.ts
└── admin/pages/OrdersList.tsx                                                      2a 2b 3 5b 6b 7b
packages/modules/quote_requests/src/
├── backend/services/quote-request-source-lookup.ts (NEW 3), rfq-admin-service.ts (9a–10)
└── admin/pages/RfqList.tsx                                                         9a–10
packages/modules/custom_fields/src/          definition, registry, commands, port, form 7a, one marker in 7b 9c 11b
packages/modules/catalog/src/backend/services/catalog-product-fragment.ts           NEW 10
packages/modules/projects/src/               list, views                            11a 11b
backend/test/{contract,integration}/, admin/test/{kit,components,modules}/
```

## Pull requests

| PR | Content | Needs | Migration |
| --- | --- | --- | --- |
| **1a** | Preference `listLayouts`, layout hook and dialog | — | no |
| **1b** | Organizations: layout, address, city, tax ID | 1a | no |
| **2a** | Orders: layout, external reference, views over a layout | 1a | no |
| **2b** | Orders: net amount and its filter | 2a | no |
| **3** | Orders: source quote, column and search. **Security review** | 2a | no |
| **5a** | Account managers on organizations | 1b | no |
| **5b** | Salesperson column and filter on orders | 5a, 2a | no |
| **6a** | Saved views on organizations | 1b, 2a | yes |
| **6b** | Kept column order on order views | 6a | yes |
| **7a** | Custom-field column option; organizations | 1b | yes |
| **7b** | Custom-field columns on orders | 7a, 2a | no |
| **8** | Head office/branch marker | 1b | no |
| **9a** | Quotes: layout, created, salesperson, sort, kept order | 6b, outside work | yes |
| **9b** | Quotes: salesperson, created and amount filters | 9a, 2b, 5b | no |
| **9c** | Quotes: custom-field columns | 9a, 7a | no |
| **10** | Quotes: product search | 9b | no |
| **11a** | Projects: layout, title link, view columns | 6b, outside work | yes |
| **11b** | Projects: custom-field columns | 11a, 7a | no |

```text
1a ─> 1b ─> 5a ─> 5b      8
 │     ├──> 6a ─> 6b      │ (after 1b)
 │     └──> 7a ─> 7b ─────┘
 └──> 2a ─> 2b, 3   (5b, 6a, 7b also need 2a)
6b + #3659 + the filter PR of 225-quote-decline-reasons ─> 9a;  9a + 2b + 5b ─> 9b ─> 10;  9a + 7a ─> 9c
6b + the computed-value PR of 223-project-value-and-parties ─> 11a ─> 11b
```

Two pull requests that change the same list screen are not open at the same time. Outside slices 9 and 11, two lanes can run in parallel: the organization
screen (1b, 5a, 6a, 7a, 8) and the order screen (2a, 2b, 3, 5b, 6b, 7b), where 5b, 6b and 7b wait for their partner in the first. They still share a few files: the OpenAPI baseline, the kit's `components/index.ts` and
`saved-views/`, the core i18n files, `packages/contracts/src/saved-list-views.ts` and the upgrade notes. The second to merge rebases, then re-records the baseline and the documentation pin last.

**Outside work.** Slices 9 and 11 start with a task that reads the code of that day; an architect then corrects contracts and tasks, and a fresh analyze runs before the first test is written. Spec 228 (row selection) may merge at any
moment: a structural column never enters the layout hook, so either order works (research R2). `specs/226-department-tasks/` also adds preference keys to the same
closed list; whoever is second keeps both.

## Layers the design leaves open: slice 4, deferred

No tasks, and nothing is built for it. Slices 1 to 3 only keep these true:

- **Resolution is one ordered lookup in one place**, `useListLayout`: own, then built-in. A group's default later goes between them (FR-002) without
  changing a list screen.
- ***Restore default* deletes** the own layout and never writes a copy of the built-in one. So a later default applies to those who
  restored, and to those who never changed anything (FR-004, FR-022).
- **A default is the same value**: an ordered array of ids under the same list id, with the same rules for unavailable columns.
- **Off-list names** stay the preference's list ids.

What is known of staff groups today, from the plan of `specs/226-department-tasks/`, which is not built and can still change, possibly to one group per person:
`groupIdsOf` may answer several ids, archived groups among them, in no order, and nothing for an inactive administrator. Archived ones must therefore be
filtered through `findByIds`. Deleting a group sends no event and keeps its row, so no foreign key clears anything: a deleted group's default is to be ignored
when read. The policy point `admin_users.staffGroupDelete` is not for clean-up. Which of several defaults wins is Q-16.

## Notes for the builder

- **Same condition for every number.** On orders all filters go into `base`. A raw fragment is made anew for every statement.
- **Callers of `OrderListService.list`**: list route, export, `orderListPort` and `prompt-tools.ts`. Two options, both **off by default**:
  `adminColumns` puts the new row fields on a row (`externalReferences`, `netAmount`, `sourceQuote`, `salespeople`, `customFieldValues`) and is set by the list route only; `includeSourceQuotes` lets `q` match quote numbers and is set
  by the list route and the export. The port's `OrderListRow` does not change, so buyer history, the customer panel and the pickers answer what they answer today.
- **Row types are written down three times** for orders: contract, service, screen. Change all three.
- **Combined cases** (filter with filter, quote with custom field) are written by whichever of the two PRs merges second; both task lists say so.
- **Reversed ranges** are refused with `400`: net amount, quote amount and created dates.
- **OpenAPI**: a slice that changes routes or schemas re-records `backend/test/fixtures/openapi-baseline.json` as that test's header says, and the diff is reviewed.
- **Upgrade notes** (FR-056): 5a names that account managers become visible to everybody who may open the organization list, 5b the same on orders.

## Risks

| Risk | Answer |
| --- | --- |
| A hidden quote shows through one of many answers | One condition; whole-answer comparison test; security review (research R9) |
| The walk for managers is slow as an order filter | Measured in 5b before merge; a second form is named in R8 |
| The amount range on quotes reads all lines of many quotes | It runs after the currency and the other filters; measured in 9b. If too slow, a stored amount needs its own spec |
| Slices 9 and 11 are planned on screens that will change | Their first task re-reads and corrects |
| Preference document grows with removed custom fields | 100 ids and 32 KiB; unavailable ids are dropped first |
| Release with a migration rolled back | New columns have defaults and are ignored by older code |

## Rollback

Each PR can be reverted alone from the newest back. Reverting code leaves stored layouts, marks and columns unread and harmless. Nothing rewrites existing rows.

## Complexity Tracking

Empty: no dependency, no new package, no principle bent.

## Handoff

`speckit.analyze` by the product owner over spec, plan and tasks. Then 1a. The security engineer reads research R9 before slice 3 starts.
