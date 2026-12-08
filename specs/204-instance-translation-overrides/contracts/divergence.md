# Contract: the `translation-override` divergence kind and the build check

Normative for:
- `packages/contracts/src/modules.ts`;
- `packages/cli/src/lib/divergence.ts` and `divergence-artefacts.ts`;
- the two hosts, `backend/scripts/generate-divergence.ts` and `packages/cli/src/generate/divergence.ts`.

FR-019 and FR-023. Research: R-11.

## 1. Kind

```ts
DivergenceKind += 'translation-override';
DivergenceDetail += {
  readonly kind: 'translation-override';
  /** One entry per language this module overrides on the target, in SUPPORTED_LANGUAGES order. */
  readonly languages: ReadonlyArray<{ readonly language: SupportedLanguage; readonly keys: number }>;
};
```

| Field | Value |
| --- | --- |
| `key` | `translation-override:<overlay module>:<target module>` |
| `module` | the overlay module shipping `i18n/overrides/<target>/` |
| `subject` | the target module id |
| `owner` | the target module id (FR-023) |
| `rung` | `null` (R-11) |
| `reason` | `declaration.reasons[key]`: required, reconciled both ways like every kind |

- **One entry per (overlay module, target)**, created only when at least one key would be applied.
  The `keys` count is the number of applied keys in build mode: findings excluded, and conflicts
  excluded for both sides.
- The doc comment on `DivergenceKind` and the `rung` comment on `DivergenceEntry` name the new kind
  ("`null` is five kinds").
- In `DivergenceBoundary.recorded`, `'translation-override'` joins the memberless kinds in the loop
  at `divergence.ts:1412`, with a comment citing this contract.
- In the Markdown rendering, `divergence-artefacts.ts` gives it the section heading **"Strings this
  deployment overrides in another module's translations"**, and each entry line reads
  `<module> overrides <n> en / <m> pl key(s) of '<target>'`.

## 2. Findings

```ts
DivergenceFindingKind +=
  | 'stale-translation-override'       // error — override-files.md stale-key
  | 'unknown-translation-target'       // error — unknown-target
  | 'unordered-translation-override'   // error — conflict
  | 'malformed-translation-override'   // error — malformed-file
  | 'translation-placeholder-mismatch' // severity: 'warning'
```

- An `unknown-translation-target` whose target is in `unreadableTargets` has `severity: 'warning'`,
  and its `detail` carries the skip reason.
- `where` is the repository-relative override file (`backend/src/apps/<d>/modules/<m>/i18n/overrides/<t>/<l>.json`).
  An instance uses its own spelling (`apps/<d>/…`).
- `detail` names the overlay module, the target, the language and the key, as the spec's acceptance
  scenarios require (US-3 scenario 4).
- Each kind gets a `DIVERGENCE_REMEDIES` entry, for example: *"Move the override to the key the
  release note names, or delete it."*
- A `not-overlay-origin` or `target-switched-off` finding is never produced in build mode
  (`override-files.md` §5).

## 3. Input

```ts
DivergenceInput += {
  /**
   * Absent: this host could not read override files or target bundles. Recorded as one
   * `hostNotRecorded` line ("translation overrides"), never as "no overrides".
   */
  readonly translationOverrides?: {
    readonly sources: readonly TranslationOverrideSource[];   // the deployment's overlay modules, origin 'overlay'
    readonly targets: TranslationOverrideTargets;              // every module this deployment resolves
    readonly dependencies: ReadonlyMap<string, readonly string[] | null>; // overlay manifests, read statically
    /** Installed packages the host's scan skipped as unreadable: an override of one is a warning, not an error. */
    readonly unreadableTargets?: ReadonlyMap<string, string>;  // module id → skip reason
  };
}
```

`deriveDivergence` turns `dependencies` into the transitive `dependsOn` predicate, using the
reachability walk `overlay-boundary.ts` already has. It then calls `resolveTranslationOverrides`
without `presenceOf`.

## 4. Hosts

| Host | Sources | Targets |
| --- | --- | --- |
| This repository (`generate-divergence.ts`, behind `check:divergence` / `overlay:check` / `overlay:divergence`) | `translationOverrideSourcesUnder(overlayRoot, overlayModules)` (new, `packages/cli/src/lib/translation-overrides.ts`) | `DISCOVERED_MANIFESTS` (`join(dirname(manifestPath), manifest.i18n.bundlesDir)`), the `repositoryResidentPackageRoots`, the installed packages the run's `loadPackageDeclarations` scan found (`<dir>/i18n`), and the deployment's overlay modules (`<module>/i18n`); read by `translationTargetsFrom(dirs)` (new, same file). The set must equal what the run time resolves (A-1). |
| An instance (`endora generate`) | the same reader over `apps/<deployment>/modules` | `scanInstalledModulePackages(...)`'s readable packages → `<dir>/i18n`, plus the overlay modules. Its skipped packages go into `unreadableTargets`. |

**Bare core** (`DEPLOYMENT` unset) passes empty `sources`, so it has no entry and no finding.

## 5. Exit

The existing exit codes apply unchanged:
- `check:divergence` exits 1 on any error-severity finding (`divergenceExitCode`).
- `endora generate` writes, then exits 1 on any error.
- Warnings are printed and counted in `warnings=`.
