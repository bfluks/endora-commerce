# Implementation Plan: Per-deployment translation overrides

**Branch**: `feat/204-instance-translation-overrides` | **Date**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/204-instance-translation-overrides/spec.md`. Clarify is exhausted: Q-1 – Q-7 were
answered by the owner, with no open markers.

**Measured against**: `origin/master` `e1520f8937`. Drift and the spec 203 collision are covered in
research R-16; T001 re-runs the check.

## Summary

An overlay module ships `i18n/overrides/<target>/<lang>.json`. One pure resolver,
`resolveTranslationOverrides`, lives in `@endora-commerce/contracts` (R-2). From the override files,
the shipped bundles, the dependency graph and presence, it decides:
- which keys apply;
- which supplier wins;
- what is reported.

It runs in two places, so the build and the load cannot disagree:
- **at load**, in `_i18n` (boot, `i18n reload`, **Reload translations**). It writes the applied
  texts into a new `_i18n` table, `translation_overrides`, separate from the shipped
  `translation_bundles`. `I18nService` merges them **on read** (R-1). Every reader of the lookup
  therefore sees the override: the admin bundles, `translate()`, the error envelope and
  backend-composed prose. An install or upgrade of the target cannot erase it.
- **at build**, in the divergence derivation. A new `translation-override` kind records each
  (overlay module, target), and four error findings fail `check:divergence` / `endora generate`
  (R-11).

The rest of the feature:
- **English shortcuts (FR-020)** read a new non-logging port, `adminI18nOverrides` (R-9).
- **Findings** reach three surfaces: the boot log, the reload outputs, and the coverage diagnostic,
  which computes them in an on-demand dry run (R-10).
- **Stale files in built instances.** `endora build overlays` prunes emitted override files before it
  mirrors, so a deleted override stops applying in a built instance (R-12).
- **Constitution**: Principle XV gains the amendment to 4.10.0 (R-15).

## Technical Context

**Language/Version**: TypeScript 5.x strict, Node ≥ 22.22.2.

**Primary Dependencies**: existing only: Fastify, MikroORM, Zod, React 19 with
`@endora-commerce/admin-kit`. **No new dependency.**

**Storage**: PostgreSQL. One `_i18n` migration creates `translation_overrides` (data-model §1).
`translation_bundles` is unchanged.

**Testing**:
- co-located vitest in `packages/contracts/src`, `packages/modules/_i18n/src`,
  `packages/platform/src/lifecycle`, `packages/modules/{transactional_emails,cms}/src` and
  `packages/cli/{src,test}`;
- backend unit (`backend/test/unit/_i18n/`);
- backend integration (`backend/test/integration/_i18n/`), run locally on `pnpm run dev:infra:test`
  (D-198);
- an admin component test for the cache page.

**Target Platform**: backend API, the module CLI, the instance CLI (`endora generate`,
`endora build overlays`), and one admin screen.

**Project Type**: modular monorepo.
- Owning module: `_i18n`.
- Touched through published surfaces:
  - `@endora-commerce/contracts` (resolver, schemas, `DivergenceKind`);
  - `@endora-commerce/platform` (`module-text`);
  - `transactional_emails`, `cms` (FR-020 reads);
  - `settings` (cache page);
  - `@endora-commerce/admin-kit` (`reloadBundles` type);
  - `@endora-commerce/cli` (divergence, overlay build).

**Performance Goals**:
- Boot and reload read one directory walk per overlay module and parse the override files (hundreds
  of keys). That is not perceptible (spec assumption).
- The snapshot merge is one extra query per language, on a cache miss only.
- The freshness probe takes `MAX(version)` over two tables instead of one.
- The FR-020 English lookup adds **one** freshness probe per response: `overridesFor('en')` is
  called once and returns an in-memory lookup from the snapshot shared with `translate()`. A
  per-field port would have added about 210 probes to an English modules list (research R-9).

**Constraints**:
- FR-016 / SC-004: byte-identical bundles and payloads with no override files.
- Boot never fails on an override.
- Determinism (FR-015).
- No path from origin to trust except discovery (FR-004).

**Scale/Scope**: on the order of 200 keys × 6 targets × 2 languages per deployment (SC-001).

## Constitution Check

*Gate before research, re-checked after design: **PASS**, with one planned amendment (FR-018) and no
unjustified violation.*

| Principle | Verdict |
| --- | --- |
| I Modular (NN) | Holds. `_i18n` owns the new table, its migration and the port. Consumers reach it through `lazyPort` on ports they already depend on (`adminI18nService` edge exists). The resolver is a contracts helper, not another module's internals. |
| II API-first | Holds. Every shape is in `packages/contracts/src/{translation-overrides,admin-i18n,modules}.ts` first (Phase 2). The changes are additive and optional. |
| III TDD (NN) | Holds. Every phase opens with failing tests, and every FR traces to a task (tasks.md, *Traceability*). |
| IV YAGNI / deps | Holds. No dependency. One table, justified in R-1 against two smaller alternatives that do not satisfy FR-006. |
| VI / VIII naming, English | Holds. `check:naming`, `check:language` run in Phase 7. |
| IX UI reuse | Holds. The cache page reuses its existing `i18nStatus` line and `Alert` variants. |
| XI Tenancy (NN) | Holds. `translation_overrides` is `@GlobalEntity()` reference data, like `translation_bundles`. Wording is per deployment, not per tenant. |
| XII Channel scoping (NN) | Not touched. |
| XIII Command Bus (NN) | Holds. Reconcile writes are system-invariant repairs, marked `command-coverage-ignore` as `removeBundlesForModule` is. There is no operator-initiated write. |
| XV Overlay | **Amended** (FR-018, T050): "declared translation overrides" join the bounded surface. Build-time fail-closed (FR-019), deterministic precedence (FR-021), divergence report entry (FR-023), and trust by origin (FR-004) are each designed in, not deferred. Hole H-3 asks the owner to confirm the "applied at load, decided at build" wording. |
| XVI Palette | Not touched. No new admin surface. |
| XVII Activation (NN) | Holds. A switched-off overlay module's overrides stop applying (FR-024, R-4). Reads go through `effectiveState.presenceOf`, the conjunction of both axes; a degraded presence writes no override rows (R-4). A switched-off target keeps its strings, as today. The new port fails closed with `_i18n`. |

## Project Structure

### Documentation (this feature)

```text
specs/204-instance-translation-overrides/
├── spec.md
├── plan.md            # this file
├── research.md        # R-1 – R-16, spec holes H-1 – H-7
├── data-model.md      # translation_overrides, read-time merge, resolver types
├── contracts/
│   ├── override-files.md   # path, shape, resolution algorithm, findings, severities
│   ├── i18n-api.md         # reload / coverage responses, CLI output, adminI18nOverrides port
│   └── divergence.md       # translation-override kind, build findings, hosts
└── tasks.md
```

### Source code (files this feature touches)

```text
packages/contracts/src/
  translation-overrides.ts (+ .test.ts)      NEW  schemas, finding types, placeholdersOf, resolveTranslationOverrides
  admin-i18n.ts                              coverage/reload schemas, AdminI18nOverrideReadPort
  modules.ts                                 DivergenceKind / DivergenceDetail
  index.ts                                   re-export
packages/modules/_i18n/
  src/backend/entities/translation-override.entity.ts   NEW
  src/migrations/<ts>_i18n_translation_overrides.ts      NEW (scaffolded) + migrations/index.ts
  src/backend/services/override-sources.ts (+ .test.ts)  NEW  filesystem reader for one module's overrides/
  src/backend/services/bundle-reconciler.ts              resolve + write overrides after bundles
  src/backend/services/i18n-service.ts                   read-time merge, overridesFor, coverage additions
  src/backend/index.ts                                   runReconcile inputs, adminI18nOverrides port, entities
  src/backend/routes.admin.ts                            reload / coverage responses
  src/backend/cli/{reload,coverage}.ts                   output
  docs/i18n.md                                           "Overriding a module's strings from a deployment"
packages/platform/src/lifecycle/{module-text.ts,backend.ts}   FR-020
packages/modules/transactional_emails/src/backend/services/transactional-email.service.ts (+ index.ts binding)
packages/modules/cms/src/backend/services/seed-hooks.ts (+ its binding)
packages/cli/src/lib/translation-overrides.ts (+ test)   NEW  sources and targets readers for the build
packages/cli/src/lib/{divergence,divergence-artefacts}.ts
packages/cli/src/generate/divergence.ts
packages/cli/src/build-overlays/index.ts                 prune emitted i18n/overrides
backend/scripts/generate-divergence.ts
backend/src/apps/*/divergence.generated.{ts,md}          regenerated (boundary list)
packages/admin-kit/src/i18n/language-storage.ts
packages/modules/settings/src/admin/pages/CachePage.tsx + settings/i18n/{en,pl}.json
.specify/memory/constitution.md
specs/conventions/overlay-modules.md                     fixed-names row
docs/docs/architecture/customisation-ladder.md (+ docs/i18n/pl twin)
.changeset/204-*.md
```

**Structure decision**: extend `_i18n` and the existing divergence derivation. There is no new
module, package or check script (R-11 rejects a separate script).

## Delivery shape and size

**Owner estimate**: about 2 days. **This plan is about 3 – 3.5 builder-days.** The overrun has three
causes:
- **The build check (FR-019, FR-023) is a full divergence kind** with two hosts. That is about one
  day, the largest single block.
- **FR-006 forces a table** (R-1), with its migration and the read merge.
- **FR-020 needs a new port** and three consumers (R-9).

**What can be cut without touching the core promise.** Each item would be the owner's call and needs
a spec change:
1. **FR-020** (English shortcuts), about −0.5 day: no port, and three consumers untouched.
2. **The instance host for the build check** (`endora generate`), about −0.3 day. Only this
   repository's `check:divergence` would fail. FR-019 names both.
3. **The cache-page UI** (H-6), about −0.2 day. Findings would go only in the response and the
   coverage diagnostic.

**Builder blocks**:

| Block | Phases | Size |
| --- | --- | --- |
| B1 contracts + `_i18n` run time | 1 – 3 | ≈ 1.25 d |
| B2 FR-020 consumers | 4 | ≈ 0.4 d |
| B3 build check | 5 | ≈ 1 d |
| B4 cache page | 6 | ≈ 0.2 d |
| B5 docs, constitution, changesets, final checks | 7 – 8 | ≈ 0.5 d |

**Parallelism**: after Phase 2 (contracts) is committed:
- B3 (stream PB) runs beside B1/B2 (stream PA) on disjoint files;
- B4 (stream PC) can start once T006 (the reload schema) is in.

tasks.md lists file ownership.

## Review

- **Checkpoint A, after the backend** (Phases 3 – 5): `qa-engineer`, `code-reviewer` and
  `security-engineer` in parallel, on a model other than the builder's.
- **Checkpoint B, after the UI** (Phase 6): `designer` (with `endora-commerce-designer`) and
  `code-reviewer`.
- **Security review: yes, light.** It covers a threat-model pass on this plan, then the diff
  (research R-14): the FR-004 origin gate, the e-mail sink of backend prose, path handling in the
  reader and the build prune, and the disclosure of paths through coverage.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| New table `translation_overrides` | FR-006 (survive install and upgrade) and the unshipped-language edge case | Merging into `translation_bundles` is erased by the install UPSERT, and the install participant cannot see overlay files. A provenance column is lost on hard uninstall and has no row for an unshipped language (R-1). |
| New port `adminI18nOverrides` | FR-020 without logging misses, and without changing packages whose English is not a mirror | `check:port-shape` refuses optional methods. A required method on `AdminI18nTranslatePort` breaks decorators (R-9). |
| Resolver in `@endora-commerce/contracts` | Build and load must give one answer (FR-019 against FR-011 – FR-013) | The CLI depends only on contracts. Two copies are what D-218 retired (R-2). |
