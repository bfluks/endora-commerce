# Tasks: Project value from quotes and orders, Organization roles, close reasons

**Input**: `spec.md`, `plan.md`, `research.md` (R-n), `data-model.md` (DM-n), `contracts/`.
**Measured against**: `origin/master` `ecac54ebae`.

**Tests are required** (Constitution III). In each task the failing test comes first. Each behaviour is
proved once, at the layer named.

**Test runs** (`specs/conventions/backend-test-suite.md`): only the files named. `pnpm run build:packages`
once after a package edit. Contract, integration and performance files run locally against
`pnpm run dev:infra:test`; pull requests do not run them in CI, so the builder reports which ran.

**Ledgers**: a task that adds a Command, a writer of `projects` or hook data also updates
`P/forms/project-writer-completeness.test.ts`, `P/services/project-hookable-actions.test.ts` and
`BT/integration/projects/audit-coverage.test.ts` where they list it, and runs them. This applies to T013,
T022, T041, T063, T067, T079 and T081. A new backend test file also runs `chk test-ownership`.

**Gate**: `speckit.analyze` is clean before T001.

## Format: `[ID] [P?] [Stream] Description (FR)`

**[P]**: different files, no dependency on an unfinished task of the phase.

| Shorthand | Path |
| --- | --- |
| `P/`, `PA/` | `packages/modules/projects/src/backend/`, `packages/modules/projects/src/admin/` |
| `PI` | `packages/modules/projects/i18n/{en,pl}.json` |
| `CF/`, `CFA/` | `packages/modules/custom_fields/src/backend/`, `…/src/admin/` |
| `CT/`, `KIT/` | `packages/contracts/src/`, `packages/admin-kit/src/` |
| `BT/`, `AT/` | `backend/test/`, `admin/test/` |
| `PLDOC/` | `docs/i18n/pl/docusaurus-plugin-content-docs/current/modules/` |

| Command | Meaning |
| --- | --- |
| `be <path>` | `pnpm --filter backend exec vitest run <path>` |
| `ad <path>` | `pnpm --filter admin exec vitest run <path>` |
| `prj <path>` | `pnpm --filter @endora-commerce/mod-projects exec vitest run <path>` |
| `ct <path>` | `pnpm --filter @endora-commerce/contracts exec vitest run <path>` |
| `chk <name>` | `pnpm --filter backend run check:<name>` |

## Streams

| Stream | Pull requests | Owns |
| --- | --- | --- |
| **S1** | PR-1 | `CT/custom-fields.ts`, `packages/modules/custom_fields/`, `KIT/…/CustomFieldValuesPanel.tsx`, `packages/modules/_i18n/i18n/`, `PA/components/ProjectCustomFields.tsx` |
| **S2** | PR-2 → PR-4 → PR-6 | `P/domain/`, `P/workers/`, value, link and merge-finalize files, analytics amounts, `LinkedRecords.tsx`, `ProjectsList.tsx`, `ProjectValueFact.tsx` |
| **S3** | PR-3 → PR-5 | dictionaries, organizations, `move-service.ts`, merge structure and Organization reassign, analytics `byReason`, `CloseProjectDialog.tsx`, `StageBar.tsx`, `ProjectOrganizations.tsx` |

Files both S2 and S3 touch, and the rule for each, are in plan.md § *Files two streams touch*.

---

## PR-1 — Web address field (Part D) · stream S1

### Phase 1: backend

- [ ] T001 [S1] `webAddressHref` (sharing the expression of `CT/product-scoped-values.ts:81`), `WEB_ADDRESS_MAX`, and `webAddress` on the definition, create and update
  schemas in `CT/custom-fields.ts`. Table in `CT/custom-fields.test.ts`: accepted addresses; refused
  `javascript:`, `data:`, relative, user name, backslash, whitespace, too long; an update without the
  key leaves it absent (FR-044, FR-046)
- [ ] T002 [S1] Migration `custom_fields_definition_web_address` (DM-1) and the column on
  `CF/entities/custom-field-definition.entity.ts`; regenerate the registry (FR-044)
- [ ] T003 [S1] Carry the mark through `CF/services/custom-field-definition-apply.ts`,
  `custom-field-definition.service.ts`, `custom-field-definitions-cache.ts`, `custom-field-read-port.ts`,
  `CF/commands/definition-commands.ts` and the serializer in `CF/routes.admin.ts`; refused on another type.
  Test: new `BT/contract/custom_fields/definition-web-address.contract.test.ts`: create, mark later, unmark,
  refusal, stored values unchanged (FR-044)
- [ ] T004 [S1] Check changed values in `validateAndMerge` and both buyer paths of
  `CF/services/custom-field-value.service.ts`; skip a carried non-address in `custom-field-carry.service.ts`.
  Cases in `BT/integration/custom_fields/value-matrix.test.ts`: changed non-address refused by name; old
  non-address kept while another field is saved; empty allowed; buyer path; one carry case in
  `carry-port.test.ts` (FR-046)
- [ ] T005 [S1] Update the OpenAPI baseline (`BT/fixtures/openapi-baseline.json`) (FR-050)

**Verification**: `ct src/custom-fields.test.ts` · `be test/contract/custom_fields/definition-web-address.contract.test.ts`
· `be test/integration/custom_fields/value-matrix.test.ts` · `be test/integration/custom_fields/carry-port.test.ts`
· `be test/contract/kernel/openapi-baseline.test.ts` · `chk custom-field-writes` · `chk entity-decorators`

**Review checkpoint 1**: code and security (address rule, all write paths).

### Phase 2: admin, texts, release

- [ ] T006 [P] [S1] The checkbox in `CFA/components/DefinitionForm.tsx`, `DefinitionEditor.tsx` and
  `CFA/lib/definition-draft.ts`; texts in `packages/modules/custom_fields/i18n/`. Test in
  `AT/modules/custom_fields/CustomFieldsPage.editor.test.tsx`: shown for text only, sent on save (FR-044)
- [ ] T007 [P] [S1] The link in `KIT/components/custom-field-values/CustomFieldValuesPanel.tsx`, read and edit, with the
  localized refusal and accessible name in `packages/modules/_i18n/i18n/{en,pl}.json`. Test in
  `kit-custom-field-values.test.tsx`: link attributes; a stored `javascript:` value and an unmarked field
  stay text; refusal at the field (FR-045, FR-046)
- [ ] T008 [S1] The same link in the reader's list of `PA/components/ProjectCustomFields.tsx`; one case in
  `AT/modules/projects/custom-fields.test.tsx` (FR-045)
- [ ] T009 [P] [S1] Docs: `packages/modules/custom_fields/docs/custom_fields.md`, `PLDOC/custom_fields.md`
  and its translation cache (FR-049)
- [ ] T010 [S1] Changesets `.changeset/223-web-address-<package>.md`: contracts, mod-custom-fields,
  admin-kit, mod-i18n, mod-projects
- [ ] T011 [S1] Designer pass: focus, contrast and a 200-character address on a narrow screen
- [ ] T012 [S1] Fix the findings of both checkpoints

**Verification**: `ad` on the three test files of T006 – T008 · `chk bundle-pairing` · `chk module-docs` · `chk docs-translations`
· `chk release-intent` · `pnpm run check:language`

**Review checkpoint 2**: code and design.

---

## PR-2 — An order from a linked quote joins the project (FR-018) · stream S2

### Phase 3: backend

- [ ] T013 [S2] `P/services/order-project-link-service.ts`: outcomes of ports-and-events.md §4, using
  `LinkService.holderOf` and `link`; `joinedFrom` through `link-service.ts` and `PROJECTS_AUDIT_KEYS`. New
  `BT/integration/projects/order-from-quote-request.test.ts`: joins once on a repeated event; closed
  project; other Organization; already linked elsewhere; frozen project is retried; an order unlinked
  by hand stays out (FR-018)
- [ ] T014 [S2] `P/workers/order-join-worker.ts` and its queue, with retries, `ctx.worker` and `onClose`; the
  subscriber on `order.created.v1` in `P/index.ts`, asking for a linked quote before queueing. In the T013
  file: a queue that refuses leaves the order placed, and a shop with no linked quote opens no system
  scope. Register the probe in `BT/unit/tenancy/scheduled-work-probes.test.ts`, reusing `anyRowExists` of
  `P/services/scheduled-work-probe.ts` unchanged (FR-018)
- [ ] T015 [S2] Case in `BT/integration/projects/off-state.test.ts`: Projects off, the order is placed and
  nothing is linked (FR-047)
- [ ] T016 [P] [S2] The history's wording in `PA/components/ProjectHistory.tsx` and `PI`; one case in
  `ProjectHistory.test.tsx` (FR-018, FR-049)
- [ ] T017 [P] [S2] `packages/modules/projects/docs/projects.md`, `PLDOC/projects.md`, cache: which orders join
  and which do not (R-3)
- [ ] T018 [S2] Changeset for mod-projects with *Upgrade note* (behaviour is on for everybody)

**Verification**: `be test/integration/projects/order-from-quote-request.test.ts` ·
`be test/integration/projects/off-state.test.ts` · `be test/integration/projects/audit-coverage.test.ts` ·
`be test/unit/tenancy/scheduled-work-probes.test.ts` · `ad test/modules/projects/ProjectHistory.test.tsx` ·
`chk off-state-coverage` · `chk module-docs` · `chk queue-names` · `chk subscribe-seam` · `chk entry-scope` · `chk entry-presence` · `chk docs-translations`

**Review checkpoint 3**: code and security (system scope, no effect on placement).

---

## PR-3 — Organization roles (Part B) · stream S3

### Phase 4: backend, the list

- [ ] T019 [S3] Contracts of admin-api.md §2 in `CT/projects.ts` with the error code
  (FR-026, FR-029, FR-033)
- [ ] T020 [S3] Migration `projects_organization_roles` (DM-2), `P/entities/project-organization-role.entity.ts`,
  `roleId` on `P/entities/project-organization.entity.ts`. In `BT/integration/projects/migration.test.ts`: up, down
  and up keep Organizations and links; the list is empty (FR-027)
- [ ] T021 [S3] `P/services/organization-role-service.ts`, the widened unions of `dictionary-service.ts`, the
  routes and the `projects:read` list; a foreign-key refusal becomes "in use". Test: new
  `BT/contract/projects/organization-roles.contract.test.ts` on `dictionary-contract.ts`; a table entry in
  `dictionary-concurrency.test.ts` (FR-026, FR-048)

**Verification**: `be` on `migration`, `dictionary-concurrency` (integration) and `organization-roles.contract`
· `chk entity-decorators` · `chk action-route-permissions`

### Phase 5: backend, the project

- [ ] T022 [S3] `roles` in `applyOrganizations` and `createProject` of `P/services/project-service.ts`, child
  action `organization_role_set`, names in `project_value_changes`. New
  `BT/integration/projects/organization-roles.test.ts`: kept when unnamed; cleared by `null`; archived
  only where held; stale version refused; a refused request writes nothing (FR-028, FR-029, FR-033)
- [ ] T023 [S3] `role` in `#summaries` of `project-read-service.ts`; one statement for a page of projects,
  asserted in the T022 file (FR-030)
- [ ] T024 [S3] History keeps the role's old name after a rename, and drops an Organization out of reach, in
  `P/services/history-service.ts`; cases in `history.test.ts` and an entry in `audit-sentinels.test.ts`
  (FR-034)
- [ ] T025 [P] [S3] Project merge: `P/commands/project-merge-structure.command.ts` fills missing roles; case in
  `project-merge-participants.test.ts`: both have a role, only the duplicate has one, run in batches of
  one (FR-035)
- [ ] T026 [P] [S3] Organization merge: `P/commands/project-merge-reassign-organization.command.ts`; the same
  three cases in `organization-merge-participant.test.ts` (FR-035)
- [ ] T027 [S3] One case in `roles-grant-nothing.test.ts`: a role changes neither visibility nor rights
  (FR-031, FR-032)
- [ ] T028 [S3] Off-state: roles refused while off and unchanged after, in `off-state.test.ts` (FR-047)
- [ ] T029 [S3] OpenAPI baseline (FR-050)

**Verification**: `be` on the integration files named and `audit-coverage` · `chk off-state-coverage` · `be test/contract/kernel/openapi-baseline.test.ts`
· `chk merge-participation` · `chk command-coverage` · `chk error-translations`

**Review checkpoint 4**: code and security.

### Phase 6: admin, texts, release

- [ ] T030 [P] [S3] `PA/pages/OrganizationRolesPage.tsx`, the tab, the path and the palette action in
  `packages/modules/projects/src/manifest.ts`. A case in `configuration.test.tsx`; the screen and the action
  absent in `AT/modules/projects/off-state.test.tsx`; the entry in
  `BT/contract/projects/palette-actions.test.ts` (FR-026, FR-047, FR-049)
- [ ] T031 [S3] `PA/components/ProjectOrganizations.tsx` on `OverviewTab.tsx`, outside the declared form. New
  `AT/modules/projects/ProjectOrganizations.test.tsx`: add, set a role, remove, notice, refusal keeps the
  draft, stale version, reader sees no controls (FR-028, FR-030, FR-032)
- [ ] T032 [S3] Role choice and notice in `PA/pages/ProjectCreate.tsx`; case in `ProjectCreate.test.tsx`: no
  choice while no role is active, body sent (FR-028, FR-032)
- [ ] T033 [P] [S3] The role in `PA/zones/OrganizationProjects.tsx`; case in its test (FR-030, SC-004)
- [ ] T034 [P] [S3] History wording in `ProjectHistory.tsx`; `PI` (FR-034, FR-049)
- [ ] T035 [P] [S3] `projects.md`, `PLDOC/projects.md`, cache (FR-049)
- [ ] T036 [S3] Changesets for contracts and mod-projects

**Verification**: `ad` on the six test files · `chk module-docs` · `be test/contract/projects/palette-actions.test.ts` ·
`chk admin-surface` · `chk admin-forms` · `chk bundle-pairing` · `chk docs-translations`

**Review checkpoint 5**: code and design.

---

## PR-4 — Computed value (Part A) · stream S2 · after PR-2

### Phase 7: the rules, pure

- [ ] T037 [S2] `P/domain/computed-value.ts` with `computed-value.test.ts`, one table over FR-001 – FR-009: both
  tiers, cancelled, no counting order, all quotes ended, quote without a price, currency left out,
  equal moments with numbers 9 and 10, opportunity ignored, exact cents (FR-001, FR-002, FR-005 – FR-009,
  SC-001)
- [ ] T038 [S2] Contracts of admin-api.md §3 in `CT/projects.ts`; the optional basis on `ProjectRecord`
  (FR-010, FR-015, FR-017, FR-050)
- [ ] T039 [S2] The setting in `packages/modules/projects/src/manifest.ts`, its texts in `PI`, including what happens to entered values,
  and a cached reader in `P/index.ts` (FR-003)
- [ ] T040 [S2] Migration `projects_computed_value` and entity columns (DM-3); in `migration.test.ts`: existing
  projects are due, their manual values are unchanged, down and up (FR-004)

**Verification**: `prj src/backend/domain/computed-value.test.ts` ·
`be test/integration/projects/migration.test.ts` · `chk entity-decorators`

### Phase 8: keeping the figure fresh

- [ ] T041 [S2] `P/services/project-value-service.ts`: compute a batch from the ports, store by revision, raise
  the counter; entries in `PROJECT_ACCESS_READERS` and the writer ledger. New
  `BT/integration/projects/computed-value.test.ts`: a change between read and write leaves the project due;
  an older result does not win; `version` and `updated_at` do not move; no history entry; the second run
  changes nothing
  (FR-004, FR-013, FR-016)
- [ ] T042 [S2] Raise the counter in `link_add`, `link_remove` and
  `P/commands/project-merge-reassign.command.ts`; cases in the T041 file (FR-011)
- [ ] T043 [S2] `P/services/project-value-events.ts`: subscribers for the order status, the four quote events
  and `settings.value_changed`, registered in `P/index.ts`. Case: with the setting off no system scope is
  opened. Register the probe as in T014 (FR-011, FR-013)
- [ ] T044 [S2] `P/workers/value-sweep-worker.ts` (R-4). Cases in the T041 file: turning the setting on fills
  existing projects without opening them; an unannounced quote edit is found after an hour (moved clock);
  one failing project does not stop the batch; a merged project is skipped. Register `hasWork` as in T014
  (FR-012, FR-013)
- [ ] T045 [S2] Quote Requests off, then on: orders still count; a quote-based project becomes awaiting and is
  recomputed on the first tick. Projects off and on: caught up. The setting cannot be edited while Projects
  is off. Cases in `BT/integration/projects/off-state.test.ts` (FR-013, FR-047)

**Verification**: `be test/integration/projects/computed-value.test.ts` ·
`be test/integration/projects/off-state.test.ts` · `be test/unit/tenancy/scheduled-work-probes.test.ts` ·
`be test/integration/projects/audit-coverage.test.ts` · `chk off-state-coverage` · `chk queue-names` · `chk command-coverage` · `chk entry-scope`
· `chk entry-presence` · `chk subscribe-seam` · `chk transaction-context`

### Phase 9: reading it

- [ ] T046 [S2] `P/domain/value-in-effect.ts`: the rule, its SQL twin, and one table that runs both, in new
  `BT/integration/projects/value-in-effect.test.ts` (FR-003, FR-010, FR-014)
- [ ] T047 [S2] List, sort and cursor, summaries in `project-read-service.ts`. Cases in `list-sort.test.ts`: by
  computed value; a viewer without `rfqs:handle` gets the same order whatever the hidden amounts are;
  paging across the empties (FR-010, FR-014)
- [ ] T048 [S2] Every amount in `analytics-service.ts`, and `valueUnavailable`. Cases in `analytics.test.ts`:
  totals and ranking of a permitted and of a restricted viewer; the two counts apart (FR-010, FR-014, FR-015)
- [ ] T049 [S2] The live detail: `valueDetail`, a difference raises the counter, in `#detail`. Cases in the T041
  file: live before the sweep ran; a restricted viewer gets neither amount, agreement nor left-out orders
  (FR-011, FR-012, FR-014, FR-020)
- [ ] T050 [S2] `counted` and `leftOutForCurrency` in `P/services/linked-records.ts`; cases in `links.test.ts`; no
  new statement per link in `links-batched-reads.test.ts` (FR-017)
- [ ] T051 [S2] `P/services/project-read-port.ts` answers the value in effect of the caller; case in
  `project-read-port.contract.test.ts`; the column-name assertion in `P/project-access-seam.test.ts`
  (FR-010, FR-014, SC-003)
- [ ] T052 [S2] `BT/perf/projects/list.perf.test.ts`: 1 000 projects by computed value under 2 s; a detail with
  200 links; one sweep batch of 200 (SC-007)
- [ ] T053 [S2] OpenAPI baseline; the manifest's degradation text; answers with the setting off are equal to
  today's, one case in `projects.contract.test.ts` (FR-050, SC-006)

**Verification**: `be` on `value-in-effect`, `list-sort`, `analytics`, `computed-value`, `links`,
`links-batched-reads` (integration) and `project-read-port.contract`, `projects.contract`,
`openapi-baseline` (contract) · `prj src/backend/project-access-seam.test.ts` ·
`PERF_RUN=true` with `be test/perf/projects/list.perf.test.ts` · `chk port-shape` · `chk port-dependencies`

**Review checkpoint 6**: code, **security** (SC-003 on every path) and database (indexes, sweep statements).

### Phase 10: admin, texts, release

- [ ] T054 [S2] `PA/components/ProjectValueFact.tsx` in the header of `ProjectDetail.tsx`. New
  `AT/modules/projects/ProjectValue.test.tsx`: origin, agreement, left-out orders, unavailable differs from no
  value, nothing new while the setting is off (FR-010, FR-014)
- [ ] T055 [P] [S2] `PA/pages/ProjectsList.tsx`; case in `ProjectsList.test.tsx` (FR-010, FR-014)
- [ ] T056 [P] [S2] `PA/components/LinkedRecords.tsx`; case in `LinkedRecords.test.tsx` (FR-017)
- [ ] T057 [P] [S2] `PA/pages/analytics/cards.tsx`; case in `AnalyticsPage.test.tsx` (FR-015)
- [ ] T058 [P] [S2] `PI`, `projects.md`, `PLDOC/projects.md`, cache (FR-049)
- [ ] T059 [S2] Changesets for contracts and mod-projects with *Upgrade note*: the setting, off by default, and
  that entered values stop being shown while it is on

**Verification**: `ad` on the four test files · `chk bundle-pairing` · `chk module-docs` · `chk docs-translations` ·
`chk release-intent`

**Review checkpoint 7**: code and design.

---

## PR-5 — Close reasons and reminder (Part C) · stream S3 · after PR-3

### Phase 11: backend

- [ ] T060 [S3] Contracts of admin-api.md §5 in `CT/projects.ts`: bodies, detail, event, hook data, two error
  codes. `ProjectCloseInput` must still derive from the body. Adjust the `lossReasonId` cases of
  `CT/projects.test.ts` and `BT/contract/projects/projects.contract.test.ts`: the old body and the refusal of
  a missing reason must still answer as today (FR-037, FR-038, FR-040)
- [ ] T061 [S3] Migration `projects_close_reasons` and three entities (DM-5), with their merge declarations; in
  `migration.test.ts`: down keeps the single reason (FR-036, FR-041)
- [ ] T062 [S3] `P/services/win-reason-service.ts` and routes; loss reasons "in use" also through the join table.
  New `BT/contract/projects/win-reasons.contract.test.ts` on `dictionary-contract.ts`; the join-table case in
  `loss-reasons.contract.test.ts` (FR-036)
- [ ] T063 [S3] `close` in `P/services/move-service.ts`. New `BT/integration/projects/close-reasons.test.ts`: two
  reasons; old single body; both keys united; none given answers as today; archived refused; win reason
  required only while one is active; a refusal leaves the project open (FR-037, FR-038, FR-040)
- [ ] T064 [S3] Reopening clears both sets; history keeps them; same file, and an entry in
  `audit-sentinels.test.ts` (FR-039)
- [ ] T065 [S3] `lossReasons` and `winReasons` in `#detail`, as a union with the column; a row written by raw SQL
  still shows its reason (FR-039 – FR-041)
- [ ] T066 [S3] `byReason` in `analytics-service.ts`; case in `analytics.test.ts`: two reasons on one project, old
  row counted, shares of all lost (FR-042)
- [ ] T067 [S3] Event, hook data and command port; one case in `project-command-port.test.ts`: closing as completed
  through the port is refused when a reason is needed (FR-038, FR-050)
- [ ] T068 [S3] Merge keeps the survivor's reasons, one case in `project-merge.e2e.test.ts`; off-state case in
  `off-state.test.ts` (FR-047)
- [ ] T069 [S3] OpenAPI baseline (FR-050)

**Verification**: `be` on `migration`, `close-reasons`, `audit-sentinels`, `analytics`, `project-merge.e2e`,
`off-state` (integration) and `win-reasons.contract`, `loss-reasons.contract`, `project-command-port`,
`projects.contract`, `openapi-baseline` (contract) · `ct src/projects.test.ts` · `be test/integration/projects/audit-coverage.test.ts`
· `prj src/backend/services/project-hookable-actions.test.ts` · `chk error-translations` · `chk off-state-coverage`
· `chk merge-participation` · `chk command-coverage` · `chk entity-decorators`

**Review checkpoint 8**: code and database.

### Phase 12: admin, texts, release

- [ ] T070 [P] [S3] `PA/pages/WinReasonsPage.tsx`, tab, path, palette action; cases in `configuration.test.tsx`,
  `AT/modules/projects/off-state.test.tsx` and `palette-actions.test.ts` (FR-036, FR-047, FR-049)
- [ ] T071 [S3] `CloseProjectDialog.tsx` for both outcomes with the reminder, opened from `StageBar.tsx`. Cases in
  `ProjectDetail.stage-bar.test.tsx`: several reasons sent; completing without a window when there is
  nothing to ask; reminder lists roles and never blocks; reasons that fail to load (FR-037, FR-038, FR-043)
- [ ] T072 [S3] All reasons on the project's screen and in `ProjectHistory.tsx`; case in `ProjectHistory.test.tsx`
  (FR-039)
- [ ] T073 [P] [S3] The note on shares in the losses card of `PA/pages/analytics/cards.tsx`; `PI` (FR-042, FR-049)
- [ ] T074 [P] [S3] `projects.md`, `PLDOC/projects.md`, cache (FR-049)
- [ ] T075 [S3] Changesets for contracts and mod-projects with *Upgrade note*: a win reason, once created, is
  required from integrations too
- [ ] T076 [S3] Designer pass: keyboard order, focus on the first error, 20 reasons on a narrow screen (SC-005)

**Verification**: `ad` on the four test files · `chk module-docs` · `be test/contract/projects/palette-actions.test.ts` ·
`chk admin-surface` · `chk bundle-pairing` · `chk docs-translations`

**Review checkpoint 9**: code and design.

---

## PR-6 — Override by hand (FR-019 – FR-025) · stream S2 · after PR-4

### Phase 13: backend

- [ ] T077 [S2] `valueOverride` in the create and update bodies and two error codes in `CT/projects.ts` (FR-023)
- [ ] T078 [S2] Migration `projects_value_override` and the entity column (DM-4); down keeps the amount, in
  `migration.test.ts`; the override rows of the table in `value-in-effect.test.ts` (FR-021, FR-024)
- [ ] T079 [S2] `createProject` and `updateProject` in `P/services/project-service.ts`. New
  `BT/integration/projects/value-override.test.ts`, the table of admin-api.md §4, a closed project, a stale
  version, and off then on again (FR-019, FR-023, FR-024)
- [ ] T080 [S2] History for set (also with an unchanged amount), changed and ended, without the computed amount;
  cases in `history.test.ts`, key in `PROJECTS_AUDIT_KEYS` (FR-022)
- [ ] T081 [S2] `P/commands/project-merge-finalize.command.ts` and the preview in `P/merge/project-merge-rules.ts`:
  manual values only, survivor's mode kept, empty choice returns to automatic; cases in
  `project-merge.e2e.test.ts` (FR-025)
- [ ] T082 [S2] OpenAPI baseline (FR-050)

**Verification**: `be` on `migration`, `value-in-effect`, `value-override`, `history`, `project-merge.e2e`
`audit-coverage` (integration) and `openapi-baseline` (contract) ·
`prj src/backend/forms/project-writer-completeness.test.ts` · `chk command-coverage` · `chk error-translations`

**Review checkpoint 10**: code and security (the answer to a writer who may not read the source).

### Phase 14: admin, texts, release

- [ ] T083 [S2] Editing in `ProjectValueFact.tsx`; cases in `ProjectValue.test.tsx`: set, change, return to
  automatic, computed value beside it, unavailable beside it, reader has no control (FR-019, FR-020)
- [ ] T084 [P] [S2] The choice in `PA/pages/ProjectCreate.tsx`; case in `ProjectCreate.test.tsx`: automatic by
  default, body sent (FR-019)
- [ ] T085 [P] [S2] The mark in `ProjectsList.tsx` and the note in `ProjectMergePage.tsx`; cases in
  `ProjectsList.test.tsx` and `project-merge.test.tsx` (FR-020, FR-025)
- [ ] T086 [P] [S2] History wording in `ProjectHistory.tsx`; `PI` (FR-022, FR-049)
- [ ] T087 [P] [S2] `projects.md`, `PLDOC/projects.md`, cache (FR-049)
- [ ] T088 [S2] Changesets for contracts and mod-projects

**Verification**: `ad` on the four test files · `chk bundle-pairing` · `chk module-docs` · `chk docs-translations` ·
`chk release-intent`

**Review checkpoint 11**: code and design, then acceptance against `spec.md`.

---

## Order

- PR-1, PR-2 and PR-3 start together. PR-4 follows PR-2; PR-5 follows PR-3; PR-6 follows PR-4.
- Within a phase, tasks run in order unless marked [P].
- After a rebase: regenerate the migration registry and the OpenAPI baseline; never merge them by hand.
- No seed is needed: every new list starts empty, and the demo's raw rows read correctly (R-8).

## Requirement coverage

| Requirements | Tasks |
| --- | --- |
| FR-001 – FR-009, each of FR-006, FR-007 and FR-008 a table row | T037, T039, T040, T041, T046 |
| FR-010 – FR-017 | T041 – T057; FR-016: T041 (the sweep writes no history) |
| FR-018 | T013 – T018 |
| FR-019 – FR-025 | T077 – T088, T049, T054 |
| FR-026 – FR-035 | T019 – T036 |
| FR-036 – FR-043 | T060 – T076 |
| FR-044 – FR-046 | T001 – T009 |
| FR-047 | T015, T028, T030, T045, T068, T070 |
| FR-048 | T003, T021, T062, T070 |
| FR-049 | T006, T007, T009, T016, T030, T034, T035, T058, T070, T073, T074, T086, T087 |
| FR-050 | T005, T029, T038, T053, T067, T069, T082 |
