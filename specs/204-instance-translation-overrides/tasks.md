# Tasks: Per-deployment translation overrides

**Input**: `specs/204-instance-translation-overrides/`:
- `spec.md`
- `plan.md`
- `research.md` (R-n, holes H-n)
- `data-model.md`
- `contracts/override-files.md`
- `contracts/i18n-api.md`
- `contracts/divergence.md`

**Measured against**: `origin/master` `e1520f8937`.

**Tests are required** (Constitution III, NN). Every phase lists its failing tests first and ends
with a **Verification** line naming them.

**Test budget** (`specs/conventions/backend-test-suite.md`):
- run only the files named in each Verification line;
- `pnpm run build:packages` once after a package edit;
- integration files run locally against `pnpm run dev:infra:test`, one path at a time (D-198:
  pull requests do not run them), and the builder reports which ran.

**Fixtures**:
- Synthetic modules in temporary directories (`mkdtempSync`). **Never `crm` keys**: spec 203
  renames them (R-16).
- No override file is added to `backend/src/apps/example` or `acceptance`. That keeps their
  divergence reports and strings unchanged apart from the boundary word (H-5).

## Format: `[ID] [P?] [Stream] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task).
- **Streams**: `PA` contracts, `_i18n` and consumers; `PB` build check; `PC` admin UI.

## Path conventions

| Shorthand | Path |
|---|---|
| `CT/` | `packages/contracts/src/` |
| `I18N/` | `packages/modules/_i18n/` |
| `CLI/` | `packages/cli/` |
| `PLAT/` | `packages/platform/src/` |
| `BT/` | `backend/test/` |
| `BS/` | `backend/scripts/` |

## Streams and file ownership

| Stream | Owns | Starts |
|---|---|---|
| **PA** | `CT/**`, `I18N/**`, `PLAT/lifecycle/{module-text,backend}.ts` (+ tests), `packages/modules/transactional_emails/src/backend/**`, `packages/modules/cms/src/backend/**`, `BT/unit/_i18n/**`, `BT/integration/_i18n/**`, `.specify/memory/constitution.md`, `specs/conventions/overlay-modules.md`, `docs/**`, `.changeset/**`, `AGENTS.md` | now |
| **PB** | `CLI/src/lib/{translation-overrides,divergence,divergence-artefacts}.ts`, `CLI/src/generate/divergence.ts`, `CLI/src/build-overlays/**`, `CLI/test/divergence-translation-override.test.ts`, `BS/generate-divergence.ts`, `BS/check-divergence.ts`, `backend/src/apps/*/divergence.generated.*`, `BT/unit/scripts/**` | when Phase 2 is committed |
| **PC** | `packages/admin-kit/src/i18n/language-storage.ts`, `packages/modules/settings/src/admin/pages/CachePage.tsx`, `packages/modules/settings/i18n/{en,pl}.json`, `admin/test/modules/settings/**` | when T006 is committed |

**Shared files**: none between streams. `CT/modules.ts` (the kind) is PA's and lands in Phase 2,
before PB starts.

---

## Phase 1 — Setup and gates (PA)

- [ ] T001 [PA] Confirm the upstream state.
  - Re-run the drift command of research R-16, and confirm number 204 is free on `origin/master`
    and in open PRs.
  - Rebase if the drift command prints anything touching `_i18n`, `divergence.ts` or the
    constitution.
  - Run `pnpm run build:packages`.
  - Record the result in research R-16.
- [ ] T002 [PA] Confirm the facts R-3, R-4 and R-12 rest on. Read only, no code:
  - `resolvedModuleRegistry` is in `_i18n`'s cradle in `packages/test-kit/src/server/compose-test-server.ts`;
  - presence is loaded before `ctx.routes` callbacks (`compose-app.ts` "boot: load module presence");
  - `collectRuntimeAssets` recurses.

  If any of these is false, stop and return to the architect.

**Verification**: `pnpm run build:packages` exits 0, and the R-16 line is updated.

---

## Phase 2 — Contracts (PA)

- [ ] T003 [P] [PA] **Failing tests**, `CT/translation-overrides.test.ts`, one case per item of
  `contracts/override-files.md` §3:
  1. origin gate;
  2. `unexpected-entry`, `unsupported-language`, `unreadable`, `parse`, `shape`;
  3. unknown target, with `core` as unknown and `_i18n` as known;
  4. overlay switched off (dropped, no finding), and target switched off (applied plus finding);
  5. stale by own property (`constructor`, `__proto__` keys);
  6. precedence for 2 and 3 suppliers, transitive, and unordered;
  7. placeholder unknown and dropped against the same language, falling back to English;
  8. `""` applied, no finding;
  9. a Polish key the target lacks in Polish, applied;
  10. determinism: shuffled input gives deep-equal output;
  11. build mode (no `presenceOf`) gives no presence findings;
  12. `presenceOf` answering `undefined` for an overlay module counts it as present.
- [ ] T004 [PA] Implement `CT/translation-overrides.ts`:
  - `TranslationOverrideFindingSchema`;
  - the types from data-model §3;
  - `placeholdersOf`;
  - `resolveTranslationOverrides`;
  - `TRANSLATION_OVERRIDES_DIR = 'i18n/overrides'`.

  Export it from `CT/index.ts`.
- [ ] T005 [P] [PA] **Failing tests**, `CT/admin-i18n.test.ts` (new):
  - `I18nReloadResponseSchema` and the coverage schema accept payloads with and without the
    optional fields;
  - a payload without them serialises byte-identically to today's.
- [ ] T006 [PA] Implement `CT/admin-i18n.ts` (`contracts/i18n-api.md` §2, §3, §5):
  - `I18nReloadResponseSchema`;
  - `overrides` and `overrideFindings` on coverage;
  - `AdminI18nOverrideReadPort`, with its `Container name: \`adminI18nOverrides\`. Owner: \`_i18n\`.`
    marker.
- [ ] T007 [PA] `CT/modules.ts`: `'translation-override'` in `DivergenceKind`, its
  `DivergenceDetail` member, and the two doc comments (`contracts/divergence.md` §1). Extend
  `CT/modules.test.ts` if it enumerates the kinds.
- [ ] T008 [PA] Run `pnpm run build:packages`, then `pnpm --filter backend run check:port-shape`.

**Verification**:
- `pnpm --filter @endora-commerce/contracts exec vitest run src/translation-overrides.test.ts src/admin-i18n.test.ts src/modules.test.ts`
- `pnpm --filter @endora-commerce/contracts run typecheck`
- `pnpm --filter backend run check:port-shape`

---

## Phase 3 — `_i18n` run time (PA): US-1, US-2, US-3, FR-024, FR-016

- [ ] T010 [P] [PA] **Failing tests**, `I18N/src/backend/services/override-sources.test.ts`. Use a
  temp module tree. Cover:
  - an overlay module root's `i18n/overrides/**`, with module-relative `file`;
  - a non-overlay module's `<bundlesDir>/overrides/**` reported as found;
  - a module with no `manifest.i18n` still scanned;
  - an absent directory gives `[]`;
  - sorted output.
- [ ] T011 [P] [PA] **Failing integration tests**,
  `BT/integration/_i18n/translation-overrides.integration.test.ts`. Use a real DB, and
  `reconcileBundles` plus `I18nService` over a fabricated `resolvedModuleRegistry` of synthetic
  modules in a temp tree. One `it` per acceptance scenario:
  - US-1 scenarios 1, 2, 4, 5, with `core` serving `_i18n`'s override;
  - US-2 scenarios 1 – 4. Scenario 2 runs `installBundlesForModule` with a changed shipped text,
    then `removeBundlesForModule` plus install;
  - US-3 scenarios 1 – 3, which also assert the coverage `overrideFindings`;
  - the Polish-gap edge case, with coverage no longer counting the key missing;
  - a conflict keeping the shipped text;
  - FR-024: overlay off, reload, shipped; on, reload, override;
  - FR-009: no row remains after the source is deleted;
  - **SC-004 off-state**: no override files gives `getMergedBundleForLanguage` for `en` and `pl`,
    and the coverage payload, byte-equal to the same run before the migration's table has a row,
    with no new log line.
- [ ] T012 [P] [PA] **Failing tests**:
  - `BT/unit/_i18n/reload-output.test.ts` (new): CLI `reload` prints finding and summary lines, and
    the exit code is unchanged;
  - `BT/unit/_i18n/admin-routes-preference-port.test.ts` or a new
    `BT/unit/_i18n/admin-routes-overrides.test.ts`: reload and coverage responses carry or omit the
    new fields;
  - extend `BT/integration/_i18n/translate-end-to-end.integration.test.ts` with one
    `errors.<CODE>` override reaching the envelope `message` with `error.code` unchanged (US-1
    scenario 3), and one empty override giving `message: ""`;
  - **wiring**, `BT/integration/_i18n/translation-overrides-boot.integration.test.ts` (new). Compose
    through `packages/test-kit/src/server/compose-test-server.ts`, passing a caller
    `resolvedModuleRegistry` (a caller's entry of that name wins) that holds:
    - an `origin: 'overlay'` entry shipping one override;
    - an `origin: 'package'` entry shipping files at `i18n/overrides/`.

    After boot, the overlay's override answers through `translate()` and the package's is ignored
    with a `not-overlay-origin` warning (FR-004, from discovery and not from a fabricated reconcile
    input). Then switch the overlay module off and reload: the shipped text answers (FR-024, through
    `effectiveState`). This proves T017's wiring, which T011 cannot see.
- [ ] T013 [PA] Migration and entity:
  - `pnpm --filter backend run migration:new -- --module _i18n --name translation_overrides`, filled
    per data-model §1;
  - `I18N/src/backend/entities/translation-override.entity.ts`;
  - add both to `entities` and `migrations/index.ts`;
  - run `pnpm --filter backend run composer:generate` and commit what it regenerates (AGENTS.md trap 5).
- [ ] T014 [PA] Implement `I18N/src/backend/services/override-sources.ts`, the reader of
  `contracts/override-files.md` §1 – §2. It uses `node:fs` behind the same injectable options as
  `bundle-loader.ts`.
- [ ] T015 [PA] Change `I18N/src/backend/services/bundle-reconciler.ts`:
  - `reconcileBundles` takes an optional `overrides` context:
    `{ registry: RegisteredManifestEntry-shaped list, presenceOf, degraded }`;
  - after the bundle loop, it builds the resolver input (targets read with `loadModuleBundles`), runs
    `resolveTranslationOverrides`, and writes `translation_overrides` in one transaction (upsert
    present, delete absent);
  - it logs per `override-files.md` §6;
  - it extends `I18nReconcileResult` with `overrides` and `overrideFindings`;
  - with no sources and no rows, it writes nothing and logs nothing;
  - when `degraded` is true, it writes no override rows and logs one warning, but still returns
    the findings (research R-4).
- [ ] T016 [PA] Change `I18N/src/backend/services/i18n-service.ts`:
  - the snapshot merge and two-table freshness (data-model §2);
  - `overridesFor(language)` returning a synchronous lookup over the snapshot, with no
    `MissingKeyLogger` (`contracts/i18n-api.md` §5);
  - `getCoverageSnapshot` scans merged entries, adds `overrides` counts, and accepts a findings
    supplier for `overrideFindings`;
  - keep `exposedBundleNamespace` the only `_i18n` → `core` statement.
- [ ] T017 [PA] Change `I18N/src/backend/index.ts`:
  - `runReconcile` reads `resolvedModuleRegistry`, `effectiveState.presenceOf` and
    `effectiveState.isDegraded()` (R-3, R-4) without
    moving it out of plugin attach;
  - `ctx.di.providePort('adminI18nOverrides', …)` over the `adminI18nService` instance, resolved per
    call as the reconciler is (D-38b);
  - coverage gets its dry-run findings supplier;
  - `entities` gains `TranslationOverride`.
- [ ] T018 [PA] Change `I18N/src/backend/routes.admin.ts` (reload and coverage per
  `contracts/i18n-api.md` §2 – §3, validated through the new schemas) and
  `I18N/src/backend/cli/{reload,coverage}.ts` (§4).

**Verification**:
- `pnpm --filter @endora-commerce/mod-i18n exec vitest run src/backend/services/override-sources.test.ts src/backend/services/core-bundle-alias.test.ts`
- `pnpm --filter backend exec vitest run --config vitest.unit.config.ts test/unit/_i18n/reload-output.test.ts test/unit/_i18n/admin-routes-overrides.test.ts test/unit/_i18n/reconcile-timing.test.ts test/unit/_i18n/registered-bundles-shape.test.ts`
- locally, one at a time: `pnpm --filter backend exec vitest run test/integration/_i18n/translation-overrides.integration.test.ts`, `test/integration/_i18n/translation-overrides-boot.integration.test.ts`, `test/integration/_i18n/translate-end-to-end.integration.test.ts`, `test/integration/_i18n/install-uninstall-bundles.integration.test.ts`, `test/integration/_i18n/platform-error-sentences.test.ts`
- `pnpm --filter @endora-commerce/mod-i18n run typecheck && pnpm --filter @endora-commerce/mod-i18n run lint`

---

## Phase 4 — English shortcuts, FR-020 (PA)

- [ ] T020 [P] [PA] **Failing test**, `PLAT/lifecycle/module-text.test.ts`. An English reader gets:
  - a non-empty override of `module.name`, `module.description` and
    `module.nonDeactivatableReason`;
  - the manifest text when there is no override, when the override is `""`, or when the port
    throws.

  A non-English reader is unchanged. For a list of N items, `overridesFor` is called **once**
  (spy).
- [ ] T021 [P] [PA] **Failing test**,
  `packages/modules/transactional_emails/src/backend/services/declared-email-text.test.ts`: the
  same rule for `transactionalEmails.<code>.{name,description,reason}`, with one `overridesFor` call
  per response.
- [ ] T022 [P] [PA] **Failing test**,
  `packages/modules/cms/src/backend/services/seed-hooks-localize.test.ts`: the same rule. An
  operator-edited hook stays as stored.
- [ ] T023 [PA] Implement `PLAT/lifecycle/module-text.ts` (an optional
  `overrides?: TranslationOverrideLookup` argument). In `PLAT/lifecycle/backend.ts`, fetch the
  lookup **once per modules-list response** through
  `lazyPort<AdminI18nOverrideReadPort>(ctx, 'adminI18nOverrides')`, for English readers only.
- [ ] T024 [PA] Implement the `transactional_emails` `declaredText` English branch, with the lookup
  fetched once per response. Bind the port in
  `packages/modules/transactional_emails/src/backend/index.ts`.
- [ ] T025 [PA] Implement the `cms` `localizeSeededHook` English branch, with the lookup fetched
  once per hook list, and bind the port where `CmsBundleTranslate` is bound.
- [ ] T026 [PA] Run `pnpm run build:packages`, then:
  - `pnpm --filter backend run check:port-dependencies`
  - `pnpm --filter backend run check:module-boundary`
  - `pnpm --filter backend run check:port-shape`

**Verification**:
- `pnpm --filter @endora-commerce/platform exec vitest run src/lifecycle/module-text.test.ts`
- `pnpm --filter @endora-commerce/mod-transactional-emails exec vitest run src/backend/services/declared-email-text.test.ts`
- `pnpm --filter @endora-commerce/mod-cms exec vitest run src/backend/services/seed-hooks-localize.test.ts`
- `pnpm --filter backend exec vitest run --config vitest.unit.config.ts test/unit/_i18n/manifest-prose-bundles.test.ts`
- the three checks of T026

---

## Phase 5 — Build check, FR-019, FR-023, FR-010 (PB)

- [ ] T030 [P] [PB] **Failing tests**, `CLI/test/divergence-translation-override.test.ts`, modelled
  on `divergence-form-override.test.ts`:
  - one entry per (overlay, target) with the language key counts, `owner = target`, `rung = null`;
  - `undeclared-divergence` without a reason, `stale-reason` for an orphan reason;
  - each of the four error kinds, and the placeholder warning (`divergenceExitCode` 0 on the
    warning alone);
  - no input gives a `hostNotRecorded` line;
  - empty sources give no entry;
  - determinism;
  - SC-005: one tree with a stale key, an unknown target, an unordered conflict and a malformed file
    gives exactly four errors;
  - an override of an id in `unreadableTargets` gives a **warning** carrying the skip reason, so
    `divergenceExitCode` is 0 (`contracts/divergence.md` §2).
- [ ] T031 [P] [PB] **Failing tests**, `CLI/src/lib/translation-overrides.test.ts`:
  `translationOverrideSourcesUnder` and `translationTargetsFrom` over a temp tree.
- [ ] T032 [P] [PB] **Failing tests**, `CLI/src/build-overlays/build.test.ts`:
  - `i18n/overrides/core_x/en.json` is mirrored with no refusal (FR-010);
  - after the source file is deleted, a rebuild leaves no emitted copy (R-12, FR-009).
- [ ] T033 [PB] Implement `CLI/src/lib/translation-overrides.ts`.
- [ ] T034 [PB] Change `CLI/src/lib/divergence.ts` (`contracts/divergence.md` §1 – §3):
  - the `DivergenceInput.translationOverrides` input;
  - entries;
  - the finding kinds and `DIVERGENCE_REMEDIES`;
  - the boundary loop;
  - `hostNotRecorded`;
  - `describeEntry`;
  - `dependsOn` built from the `overlay-boundary.ts` reachability;
  - the `unreadableTargets` downgrade.

  This widens an existing check and adds no script, so it needs no inventory row or estate verdict.
  Read `specs/conventions/check-estate.md` before T039 anyway: if `check:divergence`'s `read:` line
  or recorded read size moves because the run now opens JSON files, follow that document. Leave
  drift inside the band alone, re-measure rather than compute, and re-record only what the band
  refuses.
- [ ] T035 [PB] Change `CLI/src/lib/divergence-artefacts.ts`: the kind label and Markdown section,
  JSON and TS serialisation, and `renderDivergenceArtefacts` passing the input through.
- [ ] T036 [PB] Repository host: `BS/generate-divergence.ts` `buildEnvironment` and the
  per-deployment render supply `translationOverrides` (§4 row 1). Its targets must equal the run
  time's set: `DISCOVERED_MANIFESTS`, resident packages, the installed packages from the run's own
  `loadPackageDeclarations` scan, and the overlay modules. Extend
  `BT/unit/scripts/check-overlay-determinism.test.ts` or `BT/helpers/divergence-fixture.ts` so a
  fixture deployment with overrides renders an entry.
- [ ] T037 [PB] Instance host, `CLI/src/generate/divergence.ts` (§4 row 2): targets come from
  `scanInstalledModulePackages(...)`'s readable packages, and its `skipped` ones go into
  `unreadableTargets`. Test it beside the existing `generate` divergence tests in `CLI/test/`.
- [ ] T038 [PB] Change `CLI/src/build-overlays/index.ts`: before `copyRuntimeAssets`, remove each
  module's emitted `i18n/overrides/` under `backend/dist/apps`. Both paths (one-shot and `--watch`)
  go through `mirrorAssets`. Then read `BS/copy-runtime-assets.ts`: if this repository's backend
  build copies `src/apps/**/i18n` into `backend/dist`, it gets the same prune and a test beside
  `BT/unit/scripts/runtime-assets.test.ts`. If it does not, record that in research R-12 (R-12).
- [ ] T039 [PB] Regenerate and commit the artefacts:
  - `pnpm --filter backend run overlay:divergence` for bare core and every deployment on disk,
    which changes the boundary list only (H-5);
  - then `pnpm --filter backend run check:divergence`
  - and `pnpm --filter backend run overlay:check`.

**Verification**:
- `pnpm --filter @endora-commerce/cli exec vitest run test/divergence-translation-override.test.ts test/divergence.test.ts test/divergence-form-override.test.ts src/lib/translation-overrides.test.ts src/build-overlays/build.test.ts`
- `pnpm --filter backend exec vitest run --config vitest.unit.config.ts test/unit/scripts/check-overlay-determinism.test.ts test/unit/scripts/check-inventory.test.ts`
- the two checks of T039
- `pnpm --filter @endora-commerce/cli run typecheck && pnpm --filter @endora-commerce/cli run lint`

### Checkpoint A: backend review (after Phases 3 – 5)

`qa-engineer`, `code-reviewer` and `security-engineer` review in parallel, on a model other than
the builder's. Security scope is research R-14:
- the FR-004 origin gate;
- the e-mail sink of backend prose;
- path handling in the reader and the build prune;
- coverage path disclosure.

Fix findings before Phase 6 merges.

---

## Phase 6 — Reload translations output, FR-014 and H-6 (PC)

- [ ] T040 [P] [PC] **Failing test**, `admin/test/modules/settings/CachePage.overrides.test.tsx`:
  - a reload response with `overrideFindings` shows a warning line with the count and does **not**
    schedule the page refresh;
  - a response without the field behaves as today: success line, then a refresh after 800 ms.
- [ ] T041 [PC] Make `packages/admin-kit/src/i18n/language-storage.ts` `reloadBundles()` return
  `I18nReloadResponse`.
- [ ] T042 [PC] `packages/modules/settings/src/admin/pages/CachePage.tsx`: the warning branch through
  the existing `i18nStatus` (`'error'` styling is not used; use the kit's warning variant if
  `StatusLine` has one, else `Alert`). New keys go in `packages/modules/settings/i18n/{en,pl}.json`:
  - `cache.i18n.overrideWarnings`: "Translations reloaded. {count} translation override(s) were
    not applied as written. Your integrator can see them in the translation coverage diagnostic.
    Refresh the page to see the new strings."
  - its Polish twin.
- [ ] T043 [PC] Run the i18n checks:
  - `pnpm --filter backend run i18n:hardcoded -- --strict`
  - `pnpm --filter backend run check:bundle-pairing`

**Verification**:
- `pnpm --filter admin exec vitest run test/modules/settings/CachePage.overrides.test.tsx test/modules/settings/CachePage.layout.test.tsx`
- `pnpm --filter admin run typecheck`
- the checks of T043

### Checkpoint B: UI review (after Phase 6)

`designer` (with `endora-commerce-designer`, `.claude/skills/ux-laws/SKILL.md`) and
`code-reviewer`.

---

## Phase 7 — Governance, docs and release intent (PA)

- [ ] T050 [PA] **Constitution amendment, FR-018** (Governance steps 1 – 3), in
  `.specify/memory/constitution.md`:
  - XV "Bounded overridable surface" adds "declared translation overrides";
  - one paragraph, from research R-15;
  - a new Sync Impact Report on top, in the 4.9.0 report's shape: status PROPOSED, owner sign-off
    2026-12-08 recorded; modified sections; "Deterministic, build-time resolution" and "No silent
    conflict" reviewed and not edited (H-3); the 4.9.0 report kept below unchanged;
  - footer `**Version**: 4.10.0 | … | **Last Amended**: <merge date>`;
  - **template review**: `grep -n "overridable\|XV" .specify/templates/*.md .claude/skills/speckit-*/SKILL.md`
    and record ✅ or ⏳ per file. Expected: no template restates XV's list. The `AGENTS.md` XV
    summary stays true;
  - **re-check at merge**: if `origin/master`'s constitution is no longer 4.9.0, re-bump and chain.
- [ ] T051 [P] [PA] Add a section "Overriding a module's strings from a deployment" to
  `I18N/docs/i18n.md` (FR-017): path, shape, languages, precedence, the findings table
  (`contracts/override-files.md` §5), the build check, reload. Update the Polish cache entry and
  the materialised file under `docs/i18n/pl/`, then run
  `pnpm --filter backend run check:docs-translations` (`specs/conventions/module-documentation.md`).
- [ ] T052 [P] [PA] `specs/conventions/overlay-modules.md`:
  - a fixed-names row: `i18n/overrides/<target>/<lang>.json` | `_i18n`'s load and the divergence
    derivation | when the deployment rewords another module;
  - one sentence in the divergence paragraph naming the `translation-override` kind.
- [ ] T053 [P] [PA] `docs/docs/architecture/customisation-ladder.md` gains a section "Declared
  translation overrides", stating that it sits on no rung and giving the report entry. Add its
  Polish twin under `docs/i18n/pl/docusaurus-plugin-content-docs/current/architecture/`.
- [ ] T054 [PA] Add changesets (`specs/conventions/release-intent.md`), one or more `.changeset/204-*.md`
  covering:
  - `@endora-commerce/contracts`, `platform`, `mod-i18n`, `mod-transactional-emails`, `mod-cms`,
    `mod-settings`, `admin-kit` and `cli`;
  - each body stating what an instance gains and that the build now fails on stale overrides.

  Then run `pnpm --filter backend run check:release-intent -- --since origin/master`. That run also
  derives the contract surface (`BS/lib/contract-surface.ts`), which must list the new
  `adminI18nOverrides` port and its interface as additions and nothing as a break. Check the bodies
  against `specs/conventions/commercial-data.md`.
- [ ] T055 [PA] Confirm the wording of the existing changelog and upgrade notes is now accurate
  (FR-017): `I18N/CHANGELOG.md`, `docs/docs/upgrading-an-instance/0.114.0.md`, and the `cms` and
  `quote_requests` changelogs. Do not edit released entries. Record the check in the PR description.

**Verification**:
- `pnpm --filter backend run check:docs-translations`
- `pnpm --filter backend run check:release-intent -- --since origin/master`
- `pnpm --filter backend exec vitest run --config vitest.unit.config.ts test/unit/docs/agents-router.test.ts`
- `pnpm run check:naming && pnpm run check:language`

---

## Phase 8 — Final verification and handoff (PA)

- [ ] T060 [PA] Run typecheck and lint for every touched workspace member:
  - `pnpm --filter @endora-commerce/contracts --filter @endora-commerce/platform --filter @endora-commerce/mod-i18n --filter @endora-commerce/mod-transactional-emails --filter @endora-commerce/mod-cms --filter @endora-commerce/mod-settings --filter @endora-commerce/admin-kit --filter @endora-commerce/cli --filter backend --filter admin run typecheck`
  - then the same with `lint`.
- [ ] T061 [PA] Run the package suites of the touched packages only (AGENTS.md, "what you touched
  includes the packages"): `pnpm --filter @endora-commerce/contracts --filter @endora-commerce/mod-i18n --filter @endora-commerce/cli run test`.
- [ ] T062 [PA] Apply trap 2 (AGENTS.md): grep `backend/test/**` for every changed export name and
  for `I18nReconcileResult`, `reloadBundles` and `DivergenceKind` consumers. Re-derive anything
  derived from changed locations.
- [ ] T063 [PA] Write the PR description:
  - FR → test traceability (below);
  - which tests ran, and which integration files ran locally;
  - holes H-1 – H-7 for product-owner acceptance;
  - hand off to `product-owner` for acceptance.

**Verification**: T060 – T062 exit 0. The list of integration files that ran locally is in the PR
description.

---

## Traceability

| FR / SC | Tasks (tests → implementation) |
|---|---|
| FR-001, FR-002, FR-005 | T003, T010, T011 → T004, T014, T015 |
| FR-003 | T003 (`core` unknown), T011 (US-1 scenario 5) → T004, T016 |
| FR-004 | T003, T010, T012 (boot wiring) → T004, T014, T017 |
| FR-006 | T011 (US-2 scenarios 1 – 2) → T013, T015, T016 |
| FR-007 | T011, T012 (envelope) → T016 |
| FR-008 | T011 (version advance) → T016 |
| FR-009 | T011, T032 → T015, T038 |
| FR-010 | T032 → T038 |
| FR-011 – FR-013 | T003, T011, T030 → T004, T015, T034 |
| FR-014 | T011, T012, T040 → T015 – T018, T042 |
| FR-015 | T003, T030 (determinism) → T004, T034 |
| FR-016, SC-004 | T005, T011 (off-state) → T006, T015, T016 |
| FR-017 | T051, T052, T055 |
| FR-018 | T050 |
| FR-019, SC-005 | T030 → T034, T036, T037 |
| FR-020 | T020 – T022 → T023 – T025 |
| FR-021 | T003, T011, T030 → T004, T034 |
| FR-022 | T003, T030 → T004 |
| FR-023 | T030 → T007, T034 – T036, T039 |
| FR-024 | T003, T011, T012 (boot wiring) → T004, T017 |
| SC-001 – SC-003 | T011 |
