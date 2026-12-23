# Implementation Plan: Project value from quotes and orders, Organization roles, close reasons

**Branch**: `feat/223-project-value-and-parties` | **Spec**: [spec.md](./spec.md) | **Measured against**:
`origin/master` `ecac54ebae`

**Artifacts**: [research.md](./research.md) (R-n, evidence, rejected alternatives),
[data-model.md](./data-model.md), [contracts/admin-api.md](./contracts/admin-api.md),
[contracts/ports-and-events.md](./contracts/ports-and-events.md),
[contracts/admin-surfaces.md](./contracts/admin-surfaces.md), [tasks.md](./tasks.md).

## Summary

Four separable parts, all in `projects` except the last:

- **A, value**: with a new setting on, a project's value comes from its orders, else its latest quote. The
  figure is stored on the project, kept fresh by a sweep over a revision counter, and read through one
  SQL expression that is `NULL` for a viewer who may not read its source. It can be overridden by hand.
  An order placed from a linked quote joins the project.
- **B, Organization roles**: a third dictionary and one nullable column on `project_organizations`.
- **C, close reasons**: a win-reason dictionary and two join tables; the single loss reason stays.
- **D, web address**: a boolean mark on a text custom field, in `custom_fields` and the admin kit.

`quote_requests`, `orders`, `carts` and `crm` are **not** changed.

## Technical Context

**Stack**: the repository's own (TypeScript, Fastify, MikroORM on PostgreSQL, Zod, BullMQ on Redis,
React admin). **New runtime dependency**: none. **Migrations**: five, all reversible: one in
`custom_fields`, four in `projects`. **New permission**: none. **New setting**: `projects.automatic_values`,
off. **Performance goal**: list of 1 000 projects by computed value under 2 s (SC-007); a change reaches
the list within a minute (SC-002).

## Constitution Check

| Principle | Verdict | How |
| --- | --- | --- |
| I Modular (NN) | Pass | Amounts come through `orderReadPort` and `quoteRequestReadPort`; no cross-module table read, no new manifest edge |
| II API-first | Pass | Zod contracts first; every change additive (admin-api.md); OpenAPI baseline per pull request |
| III TDD (NN) | Pass | Each task starts with its failing test |
| IV YAGNI | Pass | Existing dictionary, link service, sweep pattern and kit components are reused; see *Complexity Tracking* |
| V TypeScript | Pass | No `any`; amounts are decimal strings, never floats |
| VI Naming (NN) | Pass | Role codes, tables and actions name what they are |
| VII SEO | Not applicable | No storefront page changes |
| VIII English (NN) | Pass | Code and specs in English; UI texts in both bundles |
| IX UI reuse | Pass | `DictionaryScreen`, `CloseProjectDialog`, `InlineEdit`, the kit's values panel |
| X Background jobs | Pass | BullMQ scheduler and queue; no `setInterval`; idempotent |
| XI Tenancy (NN) | Pass | Rule-scoped entities; system scope only in workers and subscribers, after a presence and work check |
| XII Channel scoping (NN) | Not applicable | Projects are not channel-scoped; order numbers are compared across channels (R-5) |
| XIII Command Bus (NN) | Pass | Every write is a Command; the two bookkeeping writes use `skipAudit` with the reason recorded |
| XIV Custom fields | Pass | The mark is a definition attribute, not an interpretation of `config` |
| XV Untouched core | Pass | No instance-specific code |
| XVI Palette | Pass | Two new configuration screens registered |
| XVII Toggleable (NN) | Pass | Off-state tests extended; catch-up does not rely on an activation event (R-4) |

Re-checked after design: no violation.

## Decisions

| # | Decision | Reason |
| --- | --- | --- |
| R-1 | Stored figure; one *value in effect* expression | SQL must sort and add; one expression cannot forget the access rule |
| R-2 | Revision counter on the row, not a job per change | no lost update when a change arrives during a computation |
| R-3 | Order join by a queued job on `order.created.v1` | cannot delay or fail an order; survives a restart |
| R-4 | One 20-second sweep is trigger, backfill and catch-up | one mechanism; idempotent; nothing to run by hand |
| R-5 | Pure rule with exact decimals | testable as a table; goods net is `OrderRecord.subtotal` |
| R-6 | `value_overridden` beside the manual value | turning the setting off and on needs no write |
| R-7 | Nullable `role_id` on the pair | "at most one" follows from the key |
| R-8 | Join tables read in union with the kept single column | no backfill; rolling deployment and raw writers stay correct |
| R-9 | Boolean mark, checked only on changed values | an old value cannot block a record |

## Failure behaviour

| When | Then |
| --- | --- |
| Quote Requests off | order-based values work; quote-based ones are unavailable to everybody; first tick after its return recomputes them |
| Projects off | nothing answers; nothing is lost; the hourly check catches up |
| Redis down | links still raise the counter in PostgreSQL; the sweep resumes; an order join whose queueing failed is logged and must be linked by hand |
| One project cannot be computed | logged with the full error and its id; keeps its last figure; the batch goes on |
| Two processes sweep at once | same figures; an older result cannot replace a newer one |

**Observability**: each pass with work logs counts (computed, changed, failed) and its duration; each join
logs its outcome with the order and project ids. No amount is logged.

**Rollback**: turn the setting off (every project shows its manual value). Deploying the previous version
is safe, as every column is additive. `down()` losses are in data-model.md.

## Project structure

```text
packages/contracts/src/{projects,custom-fields}.ts
packages/modules/projects/src/
  manifest.ts
  backend/domain/{computed-value,value-in-effect}.ts            new
  backend/entities/project-{organization-role,win-reason,close-loss-reason,close-win-reason}.entity.ts   new
  backend/services/{project-value-service,project-value-events,order-project-link-service}.ts            new
  backend/services/{organization-role-service,win-reason-service}.ts                                     new
  backend/workers/{value-sweep-worker,order-join-worker}.ts                                              new
  admin/pages/{OrganizationRolesPage,WinReasonsPage}.tsx                                                 new
  admin/components/{ProjectOrganizations,ProjectValueFact}.tsx                                           new
packages/modules/custom_fields/src/…                            the mark
packages/admin-kit/src/components/custom-field-values/CustomFieldValuesPanel.tsx   the link
packages/demo-composition/src/projects.ts                       unchanged (R-8)
```

## Delivery — pull requests

Six pull requests to `master`, each complete on its own.

| PR | Ships | Tasks | Waits for |
| --- | --- | --- | --- |
| **PR-1** web address | Part D | T001 – T012 | — |
| **PR-2** order joins the project | FR-018 | T013 – T018 | — |
| **PR-3** Organization roles | Part B | T019 – T036 | — |
| **PR-4** computed value | Part A without override | T037 – T059 | PR-2 |
| **PR-5** close reasons and reminder | Part C | T060 – T076 | PR-3 |
| **PR-6** override | FR-019 – FR-025 | T077 – T088 | PR-4 |

**Waves**: 1: PR-1, PR-2 and PR-3 together. 2: PR-4 and PR-5 together. 3: PR-6. PR-2 and PR-4 have the
same owner, as do PR-3 and PR-5, so three builders are enough and at most two work in `projects`.

**PR-4 and PR-6 belong in the same platform release.** With PR-4 alone an operator who turns the setting
on has no way to put a hand-entered value in effect. The setting is off by default, so merging PR-4
first is safe.

### Files two streams touch

| File | PRs | Rule |
| --- | --- | --- |
| `packages/contracts/src/projects.ts` | 3, 4, 5, 6 | each edits its own schemas; the later one rebases |
| `P/index.ts`, `src/manifest.ts`, `i18n/{en,pl}.json` | 2 – 6 | add lines in the feature's own block |
| `P/services/analytics-service.ts` | 4, 5 | PR-5 only `byReason`; PR-4 the amounts |
| `P/services/project-read-service.ts` | 3, 4, 5 | PR-3 organizations, PR-4 value, PR-5 the detail's reasons |
| `P/services/project-audit-state.ts`, `PA/components/ProjectHistory.tsx`, `ProjectCreate.tsx`, `PA/pages/analytics/cards.tsx` | 2 – 6 | add a key, a field set or a block; no reordering |
| `off-state`, `migration`, `analytics`, `history`, `audit-sentinels` and `project-merge.e2e` test files | 2 – 6 | each part adds its own `describe` block |
| OpenAPI baseline, `migrations-registry.generated.ts` | all | regenerate after a rebase, never merge by hand |
| `docs/projects.md` and its Polish copy | 2 – 6 | one section per part |

`quote_requests` is untouched, so branches of features 208, 219 and 222 cannot conflict there. They may
touch the admin kit and `contracts`; this feature edits neither `quote-requests.ts` nor a component they are
known to add.

**Upgrade note**: carried in each pull request's changeset under *Upgrade note*. PR-2 needs one (orders now
join projects by themselves, in any setting), PR-4 (the setting and what happens to entered values),
PR-5 (a win reason, once created, is required from integrations too).

## Complexity Tracking

| Addition | Why | Simpler option rejected because |
| --- | --- | --- |
| A sweep in `projects` | catch-up, backfill and the one-minute limit | event handlers alone miss unannounced changes and everything while a module was off |
| A second queue for order joins | a lost join is made by nothing else | in-process retry dies with the process |
| Two join tables | several reasons with a foreign key | an array column has no reference check |

## Risks

| Risk | Mitigation |
| --- | --- |
| The amount of a quote leaks through a reader added later | one expression; computed columns outside `VISIBLE_PROJECT_COLUMNS`; a test that only the value files name them; security review of PR-4 |
| The project's screen loads every linked record at each open | reads are batched; a project with 200 links is in the performance test |
| The sweep loads a very large shop each hour | batches of 200, a cap per tick; measured in the performance test before merge |
| An integration completes projects, then someone adds a win reason | said on the screen, in the docs and in the upgrade note |

## Questions for the owner

| # | Question | Options | Recommended |
| --- | --- | --- | --- |
| OQ-1 | Should orders the platform does not tie to the quote (a second order from it, or one entered by an administrator or an API client) also join? | A: no, link by hand. B: yes, as a separate feature that lets an order name its quote | A |
| OQ-2 | After Projects was off, may the list lag by up to an hour? The project's own screen is right at once | A: accept. B: shorter check, more load | A |

The plan is written for A in both.
