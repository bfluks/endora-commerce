# Research: Per-deployment translation overrides

**Spec**: `specs/204-instance-translation-overrides/spec.md` (clarify exhausted, Q-1 – Q-7).
**Measured against**: `origin/master` `e1520f8937` (the branch point `524eaa0139` carries only the
spec commits). Paths are relative to the repository root.

Every decision is written as **decision → rationale → alternatives rejected**.

---

## R-1 Where an applied override is stored, and where it is merged

**Decision**: a new `_i18n`-owned table, `translation_overrides`, with one row per
`(target module id, language)`. It holds the applied override texts and, for each key, the overlay
module that supplied it. `translation_bundles` keeps exactly the shipped strings and is written by
the same code as today. `I18nService` merges the two tables **on read**, when it builds its
per-language snapshot. An override applies only where its key is an **own property** of the target's
shipped English entries (R-6).

**Rationale**:
- **Install and upgrade (FR-006).** `lifecycleParticipant.onModuleInstalled`
  (`packages/modules/_i18n/src/manifest.ts`) receives only `{moduleId, manifest, modulePath, em}`.
  `module:*` commands compose no container (D-157.2/.4), so this path cannot see other modules'
  files, and `effectiveState` is cold there. Its single-statement UPSERT sets
  `entries = excluded.entries` (`i18n-service.ts` `installBundlesForModule`). With overrides in a
  separate table, nothing on that path has to change. The overrides survive any reinstall or
  upgrade of the target, including a hard uninstall followed by an install. Read-time filtering
  drops an override whose key the new release removed.
- **A language the target does not ship.** A Polish override of a key in a module that ships only
  `en.json` has no `translation_bundles` row to sit on. The edge case "fills the gap" needs a row
  of its own.
- **FR-009 (removal).** A full reconcile replaces the table's contents with what the files
  currently say. Deleting the source deletes the stored text at the next load or reload.
- **FR-020 and coverage** need to know, per key, whether it is overridden and by whom (R-9, R-10).
  The `sources` column records that.

**Alternatives rejected**:
- *Merge at write into `translation_bundles.entries`.* The install UPSERT would erase the
  overrides. Restoring them would need the overlay files, which the install participant cannot
  reach, or a carry-forward of the old row, which is lost on a hard uninstall. It also has no row
  for a language the target does not ship.
- *A provenance column on `translation_bundles`.* The hard-uninstall path deletes the row
  (`removeBundlesForModule`), and there is still no row for an unshipped language.
- *Per-process memory.* A reload served by one API replica would not reach the others. The
  database version vector is the existing propagation channel (`MAX(version)`, research §R9 of
  feature 019).

**Cache freshness**: override rows take `version` from the **same** sequence,
`translation_bundles_version_seq`. The freshness probe in `getMergedBundleForLanguage` becomes the
greater of the two tables' `MAX(version)` for the language. A reconcile always re-upserts every
bundle row, so a pass that only deletes override rows still advances the maximum.

---

## R-2 One resolver, shared by the run time and the build check

**Decision**: the resolution is one pure function, `resolveTranslationOverrides(input)`, in
`packages/contracts/src/translation-overrides.ts`. It sits beside the file schema, the finding
types and `placeholdersOf`. It never touches the filesystem: each caller reads the files and hands
over their text.
- `_i18n` calls it at boot and reload, and for the coverage dry run.
- `packages/cli`'s `deriveDivergence` calls it for the build check.

**Rationale**:
- FR-019 and FR-011 – FR-013 must answer the same question in two places: the build and the load.
  Two implementations would disagree, which is the defect D-218 closed for runtime assets.
- `@endora-commerce/cli` depends only on `@endora-commerce/contracts` (and `typescript`), and
  `_i18n` depends on contracts too. Contracts is therefore the only package both can import.
- Contracts already carries pure helpers beside its schemas (`accept-language.ts`).

**Alternatives rejected**:
- *In `_i18n`.* The CLI cannot depend on a module package.
- *In `@endora-commerce/platform`.* The CLI does not depend on the platform, and an instance's CLI
  must not pull it in.
- *Two copies kept in step by a test.* That is the arrangement D-218 retired.

---

## R-3 Where origin and dependencies come from, on every path

**Facts**:
- The boot and admin-reload reconcile walks `lifecycleManifestRegistry().modules` (`_i18n`
  `backend/index.ts` `runReconcile`). Its `LoadedModuleEntry` has no `origin`:
  `buildStaticRegistry` drops it.
- `I18nReconcileEntry` narrows the manifest to `{id, i18n}`, which loses `dependencies`.
- The CLI `reload` walks `resolvedModuleRegistry`. Its `RegisteredManifestEntry` carries `origin`,
  set at construction (`packages/platform/src/lifecycle/manifest-registry.ts`), and the full
  manifest.

**Decision**: both paths read **`resolvedModuleRegistry`** (`ctx.cradle`, a platform-owned name any
module may read) for the override scan. That list gives each module's `origin`, its
`manifest.dependencies` and its `filePath`. The **bundle walk is unchanged**: it stays on
`lifecycleManifestRegistry` at plugin attach, which `test/unit/_i18n/reconcile-timing.test.ts` pins.
The scan covers every overlay entry, **including those with no `manifest.i18n`**, which the bundle
walk counts as `skipped`. An overlay module may ship only overrides.

**Module root**:
- For an overlay module: `dirname(filePath)`, the module directory, which holds `manifest.ts` (or
  `manifest.js` in `backend/dist/apps`).
- For a core or package module (FR-004 detection only): `join(dirname(filePath), bundlesDir)`. That
  is the same anchor the bundle loader uses (`manifestPath` is `<package>/package.json` for packaged
  modules, `manifest-index.generated.ts`). Every manifest in the tree declares `bundlesDir: 'i18n'`
  (77 of 77, measured).

**Alternatives rejected**:
- *Derive origin from the path.* D-157.6(b) did that, and it misclassified the first module package
  (`manifest-registry.ts`, `origin` doc block).
- *Add `origin` to `LoadedModuleEntry`.* That is a platform change touching every registry consumer
  for one reader that already has a list carrying it.

---

## R-4 Which overlay modules are on (FR-024), and which targets are switched off (FR-012)

**Decision**: boot and reload ask `effectiveState.presenceOf(id)`
(`@endora-commerce/platform/kernel`; tri-state) for each overlay module that ships overrides and for
each target. They also ask `effectiveState.isDegraded()` once per pass.
- An overlay module whose presence is **known to be off** (`presenceOf(id) === false`) is **left out
  before** conflict detection. A module that is off does not take part (hole H-2).
- `undefined` (the module is unknown to the presence cache, e.g. a first boot before its registry
  row converges) counts as **present**. Wording is not a gate, and dropping it would wipe its rows at
  the next full replace.
- **Degraded presence**: when `isDegraded()` is true, the pass writes **no** override rows (the
  table keeps what the last healthy pass wrote) and logs one warning. The bundle reconcile proceeds
  as today. A full replace computed from a presence the platform itself calls unreliable could
  silently delete every override (`isPresent` fails closed on a cold or degraded cache).
- A target that is known to be off still receives its overrides, and gets a `target-switched-off`
  finding.

**Rationale**:
- Presence is a composition input: it is loaded at `boot: load module presence`, before routes
  attach (`packages/platform/src/composition/compose-app.ts`).
- The module CLI host gates the declaring module on presence before it runs a command
  (`packages/platform/src/cli/module-commands.ts`), so presence is warm in `_i18n reload` too.
- The install path never asks (R-1), so its cold cache does not matter.

**Alternatives rejected**:
- *Read `presence(id)?.operatorActivated`.* That is one axis. Principle XVII is the conjunction,
  which is what `presenceOf` returns when it knows the module.
- *`isPresent(id)`.* It collapses "off", "unknown" and "cold cache" into `false`, so a degraded
  boot would delete every override row. Fail-closed is right for a gate, and wrong for a projection
  that a full replace rewrites.

---

## R-5 Precedence and conflicts (FR-021), including more than two modules

**Decision**: for one `(target, language, key)`, let *S* be the overlay modules that supply it and
are present.
- If *S* has one member, it wins.
- Otherwise the winner is the member that depends on **every** other member, transitively through
  manifest `dependencies`.
- If no member does, the key keeps the shipped text and one `conflict` finding names all of *S*,
  sorted.

Dependency reachability is a pure predicate the caller passes in:
- at run time, from `resolvedModuleRegistry` manifests;
- at build time, from `readManifestDependencies` / `overlayDependenciesOf`
  (`packages/cli/src/lib/overlay-boundary.ts`), the reading `check:module-boundary` already uses for
  overlay ports.

**Rationale**: with two members this is exactly FR-021. With N members it is the only rule that
never picks by position (Principle XV, "no silent last-wins"). Spec hole H-1 records that the spec
speaks of two.

**Alternatives rejected**:
- *A deployment-declared order in `divergence.ts`*, as `decorationOrder` is. The owner chose the
  dependency graph (Q-2), and a second ordering source could disagree with it.

---

## R-6 Stale keys, unknown targets, the chrome bundle

**Decision**:
- **Stale**: the key is not an own property (`Object.hasOwn`) of the target's shipped **English**
  entries. Using `in` would let `constructor` or `__proto__` pass.
- **Unknown target**: the target id is not a module id in the registry the caller passes in. The
  name `core` is unknown, and `_i18n` is the chrome bundle (FR-003, A-2). The rename to `core`
  happens only at read time, through the existing `exposedBundleNamespace`. Override rows are
  keyed `_i18n`, as bundle rows are.
- **Read-time filter**: the snapshot merges only keys that are still own properties of the target's
  current English row. After an upgrade, a removed key stops applying at once, even before the next
  reload reports it (FR-011).

**Alternatives rejected**:
- *Stale against the same language.* FR-011 defines stale against English, and the Polish-gap edge
  case relies on that.

---

## R-7 Placeholder comparison (FR-022)

**Decision**: `placeholdersOf(text)` is `{name}` matched by `/\{(\w+)\}/g`, the same expression as
`interpolate` in `i18n-service.ts` and `packages/admin-kit/src/i18n/interpolate.ts`. The override is
compared with the shipped string in the **same** language, or the English one when the target has
none in that language. There are two finding fields, `unknownPlaceholders` and
`droppedPlaceholders`, and the override is always applied. At build time the finding is a
`warning`, which never fails the run (FR-019).

---

## R-8 Empty values

**Facts**:
- `TranslationBundleEntriesSchema` allows `""` as a value: `z.record(z.string().min(1), z.string())`,
  in `packages/contracts/src/admin-i18n.ts`.
- `translate()` treats `""` as found: `requested != null`.
- `translateErrorMessage` (`packages/platform/src/kernel/i18n/error-envelope-options.ts`) passes
  `""` through, because it compares only with the placeholder.
- The admin resolver uses `!= null`.

So an empty override gives an empty `error.message` and an empty admin label, as the spec's edge
cases require. No change is needed.

**However**, all three FR-020 sites map `''` to the declared English, deliberately ("a list is never
rendered with a key in it"):
- `module-text.ts` `translated()`;
- `transactional-email.service.ts` `declaredText()`;
- `cms/.../seed-hooks.ts` `localizeSeededHook`.

**Decision**: keep that mapping on the three surfaces. An empty override of a module name, an e-mail
name or a seeded hook answers the declared text there, and blanks the string everywhere else. This
is spec hole H-4 for the product owner.

---

## R-9 English shortcuts (FR-020) through a new read port

**Decision**: `_i18n` provides a second port, `adminI18nOverrides`
(`AdminI18nOverrideReadPort.overridesFor(language): Promise<TranslationOverrideLookup>`). It returns
the applied override texts of one language as a lookup, `(moduleId, key) → string | null`, taken
from the same snapshot `translate()` reads. Each of the three sites calls it **once per response**
for an English reader, then answers each field with the non-empty override, or else the manifest's
or seed's English.

**Why a lookup and not a per-key method**: `getMergedBundleForLanguage` runs a `MAX(version)`
freshness probe on **every** call, and after R-1 it probes two tables. A per-key method on an
English modules list (about 70 modules × 3 fields) would add about 210 probes to a response that
runs none today. One call per response costs one probe. A port shape is additive-only once
published, so the batch shape is chosen now.

**Rationale**:
- The port does not call `MissingKeyLogger`. Routing English through `translate()` would log a miss
  for every key a bundle lacks (e-mail names are not all mirrored), which changes coverage and
  breaks FR-016.
- A package whose `en` bundle is not a mirror of its manifest keeps showing its manifest English.
  FR-020 says "exactly as today when there is no override".

**Alternatives rejected**:
- *An optional method on `AdminI18nTranslatePort`.* `check:port-shape` refuses optional methods
  (`specs/conventions/contract-surface.md`).
- *A required method on `AdminI18nTranslatePort`.* That interface is bound by a container and is
  `additive-only` in the `write` direction for an overlay that decorates `adminI18nService`. A new
  required member breaks a decorator that does not implement it.
- *Removing the English shortcut and calling `translate()`.* It has the two defects above.

The consumers already depend on `_i18n` through `adminI18nService`, so the new `lazyPort` edges need
no new manifest dependency. `check:port-dependencies` must stay green.

---

## R-10 Where findings are reported (FR-014)

**Decision**:
- **Boot log**: one `warn` line per finding, and one `info` summary line. Both are emitted only when
  an override file exists or a finding exists.
- **`i18n reload` (CLI)**: the same lines on `err`. The exit code is unchanged: findings are
  warnings, and only `failed > 0` exits 1.
- **`POST /api/v1/admin/i18n/reload`**: the response gains `overrides` (applied count) and
  `overrideFindings`, both **omitted** when empty (FR-016).
- **`GET /api/v1/admin/i18n/coverage`**:
  - per-language `overrides: [{ overlayModuleId, count }]`, read from `translation_overrides.sources`
    (what is applied);
  - top-level `overrideFindings`, from an **on-demand dry run** of the resolver over the current
    files, registry and presence;
  - both omitted when empty.

**Rationale**: the dry run is deterministic and identical in every replica, and nothing needs
storing. It reads a few hundred keys, at the cadence of an admin diagnostic.

**Alternatives rejected**:
- *The last reconcile's findings, kept in memory.* Another replica's reload is invisible.
- *A findings table.* That is persistence for a derived value.

---

## R-11 The build check (FR-019, FR-023)

**Decision**: the check lives in the divergence derivation, `deriveDivergence`
(`packages/cli/src/lib/divergence.ts`). It runs under `check:divergence` and `overlay:check` here,
and under `endora generate` in an instance (`packages/cli/src/generate/divergence.ts`).
- **New `DivergenceKind`** `'translation-override'`, one entry per (overlay module, target):
  - `subject` and `owner` are the target id;
  - `rung` is `null`;
  - `detail` is `{ kind, languages: [{ language, keys }] }`;
  - the key is `translation-override:<overlay>:<target>`;
  - a reason is required in `divergence.ts` (`undeclared-divergence` and `stale-reason` as for every
    kind).
- **New `DivergenceFindingKind`s**:
  - `stale-translation-override`, `unknown-translation-target`, `unordered-translation-override`
    and `malformed-translation-override` are errors;
  - `translation-placeholder-mismatch` is a warning.
- **New optional `DivergenceInput.translationOverrides`**
  `{ sources, targets, dependencies }`. Each host supplies it:
  - **This repository** (`backend/scripts/generate-divergence.ts` `buildEnvironment`): the targets
    must be the set the run time resolves (core, the deployment's overlay modules, installed
    packages, A-1). They are:
    - every `DISCOVERED_MANIFESTS` entry, at `join(dirname(manifestPath), manifest.i18n.bundlesDir)`;
    - the repository-resident packages (`repositoryResidentPackageRoots`, `<dir>/i18n`);
    - the installed packages the same run already scans for the owner map
      (`loadPackageDeclarations`, `<dir>/i18n`);
    - the deployment's own overlay modules (`<module>/i18n`).
  - **An instance** (`endora generate`): targets are `scanInstalledModulePackages(...)`'s readable
    packages (`<dir>/i18n`), plus the overlay modules.
  - **A package the scan skipped** (`SkippedInstalledPackage`, unreadable `package.json`) is passed
    as an `unreadableTargets` id. An override of it is reported as `unknown-translation-target`
    with **`severity: 'warning'`** and the skip reason. Otherwise a client's build would fail over a
    broken third-party package rather than over its own override. The run time skips that package
    too, so the override is inert there, and reported.
  - Absent input means the host could not read targets. That produces one `hostNotRecorded` line,
    not silence.

**Rung `null`**: the ladder ranks ways of changing what core **does**
(`docs/docs/architecture/customisation-ladder.md`). A translation override changes wording, and its
cost is the upgrade review, sized by key count. It sits on no rung, as `registration` and
`omission` do. The detail carries the key counts that size it.
- *Rung 0 (configuration) rejected*: that rung is operator data at run time.
- *Rung 2 rejected*: `form-override` sits on rung 2 because it changes a form's behaviour.

**D-302 (closed sets)**: `DivergenceKind` and `DivergenceFindingKind` are not rows the contract-surface
instrument derives. Its derivation covers 186's port rows and 197's zone rows
(`specs/conventions/contract-surface.md`). Specs 188, 189 and 193 each added members without an
`@extensible` marker. This feature follows that precedent and does not add the marker (out of
scope).

**The boundary line**: the loop at `divergence.ts:1412` adds memberless kinds to
`boundary.recorded` unconditionally, so a reader can tell "not looked at" from "not a divergence".
Adding `'translation-override'` there changes every generated report, bare core included, by one
word in one list. Making it conditional would break the house rule. This conflicts with US-4
scenario 2 ("byte-identical"), which is spec hole H-5. The plan regenerates the artefacts once
(T039) and reads US-4.2 as "no entry, no finding".

**Check-estate obligations** (`specs/conventions/check-estate.md`): this widens an existing check
and adds no script, so it needs no inventory row and no estate verdict. If `check:divergence`'s
`read:` line or recorded read size moves because it now opens JSON files, follow that document:
- leave drift inside the band alone;
- re-measure, never compute from a delta;
- re-record only an entry the band refuses.

**Alternatives rejected**:
- *A separate `check:translation-overrides` script.* That is a second instrument over the same
  overlay tree. An instance has no check estate (`instance-tree.md` §2.5), and `endora generate` is
  the only build step it runs.

---

## R-12 Built instances (FR-009, FR-010)

**Facts**:
- `collectRuntimeAssets` (`scripts/lib/runtime-assets.mjs`) recurses and classifies `.json` as an
  asset. `i18n/overrides/<t>/<lang>.json` is therefore mirrored into `backend/dist/apps/...` by
  `endora build overlays` (`packages/cli/src/build-overlays/index.ts`), with no refusal.
- `copyRuntimeAssets` only copies. `overlay-freshness.ts` compares code units only (`.ts` to `.js`).
  An override file deleted from the sources therefore **stays in `backend/dist/apps`** and keeps
  applying, which breaks FR-009 and US-2 scenario 4 in an instance.

**Decision**: before it mirrors, `endora build overlays` deletes each module's emitted
`i18n/overrides/` subtree. The asset set is then exactly the current sources. In this repository,
overlay modules load from source under `tsx`, so the defect should not arise. T038 confirms that
`backend/scripts/copy-runtime-assets.ts` does not carry a stale override copy into `backend/dist`,
and applies the same prune there if it does.

**Alternatives rejected**:
- *Extend `overlay-freshness` to JSON assets.* That reports the problem but does not fix it, and it
  widens a platform refusal.
- *Clean all of `dist/apps`.* That breaks `--watch` incremental compiles.

---

## R-13 Off-state (FR-016, SC-004)

With no override file anywhere:
- the resolver returns nothing and `translation_overrides` stays empty;
- the snapshot merge is a no-op, so the served JSON is byte-identical;
- no new log line is written, and the reload and coverage responses omit the new fields.

The migration adds an empty table. T011 proves the off-state over the served bundles in both
languages and over the coverage payload.

---

## R-14 Threat surface

| Surface | Risk | Control |
| --- | --- | --- |
| Who may override (FR-004) | A third-party package rewrites another module's sentences, for example an error envelope telling a buyer to pay elsewhere | Origin comes from discovery (`RegisteredManifestEntry.origin`), never from a declaration. Files of a non-overlay origin are ignored and reported. This is the main control. |
| Override text in HTML sinks | `<script>` in an override | No admin or storefront sink rendering translations as HTML was found (a same-line grep for `dangerouslySetInnerHTML` beside `t(`, a message or a label found none). **The security review confirms this.** React escapes text. The error envelope is JSON. Backend-composed prose reaches e-mails and push. **Review item**: confirm that the transactional e-mail renderer escapes the variable sample values (`transactional-email.service.ts:617`). |
| Trust level | — | An overlay module already runs arbitrary server code in the deployment, so an override file grants nothing new. Override text has the same trust as shipped bundles. |
| Placeholders | A param value injected into a new position | Params are the caller's, as today. An unknown placeholder renders literally (FR-022). No new interpolation syntax. |
| Paths | Traversal through a target directory name | The target id is only compared with registry ids. Paths are built under the module root from `readdir` output. Reported `file` values are module-relative, so the coverage endpoint (`settings:read`) does not disclose host paths. |
| Denial of service | A huge override file | The integrator authors it in the instance repository, with the same exposure as a shipped bundle. No limit is added. |

**Security review: yes, light.** The `security-engineer` runs a threat-model pass on this plan and
reviews the diff, focused on the FR-004 origin gate, the e-mail sink, and path handling in the
reader and the build prune.

---

## R-15 Constitution amendment text (FR-018)

The draft for T050 follows the 4.9.0 report's shape (`.specify/memory/constitution.md` lines 1–60).
- In XV, "Bounded overridable surface" gains **"declared translation overrides"** after "declared
  policy participants".
- One paragraph is added after the policy-participant sentences:

> A translation override replaces the text of keys a module already ships in a language the platform
> supports. It is a file at a fixed path in one of the deployment's own overlay modules, and only
> there: an override shipped by any other origin is ignored and reported. The deployment's build
> fails on an override whose key or target module does not exist, on a malformed override file, and
> on two overlay modules that override one key when neither depends on the other. Where one depends
> on the other, the dependent one wins. The texts are applied when strings load and reload, from the
> files the build fixed. A load re-derives the build's answer and only warns, so an instance keeps
> booting on a stale build. Every applied override is listed in the deployment's divergence report.

- MINOR, 4.9.0 → 4.10.0. "Deterministic, build-time resolution" and "No silent conflict; unknown
  targets fail closed" are reviewed and not edited: the build fails closed, and the load applies
  what the build decided (hole H-3).
- **Re-check at merge**: if `origin/master` has moved past 4.9.0, re-bump and chain, per spec 178's
  R-A3 rule as the 4.9.0 report cites it.

---

## R-16 Drift and collision

- **Spec 203** (`fork/feat/203-quote-led-crm`, plan and tasks only) adds `crm` bundle keys and runs
  `test/unit/_i18n`. This feature touches no `crm` file and no `crm` bundle. Test fixtures must
  **not** target `crm` keys, because a 203 rename would turn them red. They use synthetic modules in
  temporary directories.
- **The `AGENTS.md` appendix is not updated by this plan.** On the branch name
  `feat/204-instance-translation-overrides`, `.specify/scripts/bash/setup-plan.sh` and
  `update-agent-context.sh` resolve `specs/201-carousel-scroll-end/` rather than this directory.
  They match on the numeric prefix, so a stray template copy was written there and deleted. The
  appendix is generated and must not be hand-edited (AGENTS.md, *Do not touch*), and this feature
  declares no dependency. The appendix's only other content, the recent-slug list, is left for
  the next correct run of the script. If 203 also lands a change there, that is the only textual
  overlap with spec 203.
- **Drift command** (T001):
  ```bash
  git log --oneline 524eaa0139..origin/master -- packages/modules/_i18n packages/cli/src/lib/divergence.ts packages/contracts/src/admin-i18n.ts packages/contracts/src/modules.ts .specify/memory/constitution.md
  ```

---

## Spec holes (for `product-owner` analyze; no FR changed)

- **H-1** FR-021 speaks of two modules. The plan generalises to N (R-5).
- **H-2** Whether a switched-off overlay module still counts towards a conflict. The plan says no:
  it is filtered first.
- **H-3** XV's "resolve at build/composition time, not at runtime" against overrides applied at
  `i18n reload`. FR-018's paragraph does not address it. The R-15 wording does, and the owner should
  confirm it.
- **H-4** An empty English override on the three FR-020 surfaces answers the declared text, not
  `""` (R-8).
- **H-5** US-4 scenario 2 asks for a byte-identical report. The boundary `recorded` list gains one
  word in every report, once (R-11).
- **H-6** FR-014 "output of **Reload translations**": the spec does not say how the screen shows
  it. The plan shows a warning line with the count, and with findings it does not auto-refresh the
  page (T042).
- **H-7** US-3 lists its scenarios out of order: 1, 2, 4, 3.
