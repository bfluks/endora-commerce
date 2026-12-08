# Contract: override files and their resolution

This contract is normative for three things:
- the run-time scan in `_i18n`;
- the build check (`packages/cli`);
- the shared resolver `resolveTranslationOverrides` (`packages/contracts/src/translation-overrides.ts`).

It covers FR-001 – FR-005, FR-011 – FR-013, FR-015, FR-021 and FR-022. Research: R-2 – R-7.

## 1. Path and shape

```text
<overlay module root>/i18n/overrides/<targetModuleId>/<lang>.json
```

- **The overlay module root** is the module directory under
  `apps/<deployment>/modules/<id>/`, here and in `backend/dist/apps/…` in a built instance.
- **`<targetModuleId>`** is the target's registered module id. It is `_i18n` for the chrome bundle
  (FR-003). `core` is never valid.
- **`<lang>`** is `en` or `pl` (`SUPPORTED_LANGUAGES`).
- **Content** is a JSON object accepted by `TranslationBundleEntriesSchema`: a flat map of
  non-empty keys to strings. `""` is a valid value (Q-7).
- **Anything else under `i18n/overrides/`** is a `malformed-file` finding with reason
  `unexpected-entry`. That covers a file directly in `overrides/`, a nested directory under
  `<target>/`, and a non-`.json` file.
- **The module's own `i18n/<lang>.json` loader** keeps ignoring subdirectories
  (`bundle-loader.ts` filters `.json` entries). Nothing about the module's own bundle changes.

For a **non-overlay** module (FR-004), the scanned directory is
`join(dirname(filePath), manifest.i18n?.bundlesDir ?? 'i18n', 'overrides')`. Every file found there
is reported, and none is parsed.

## 2. Reading (callers)

A caller produces one `TranslationOverrideSource` per file, sorted by `(moduleId, file)`:
- the module id;
- the module's origin, **from discovery** (`RegisteredManifestEntry.origin`, research R-3);
- the module-relative file path;
- the raw text, or the read error.

The caller also passes:
- `targets`: every resolved module's shipped `en`/`pl` entries, read with `loadModuleBundles`. A
  module whose own bundle fails to load is passed as a target with no entries, so its overrides are
  reported as stale and never applied over a broken bundle.
- `dependsOn`: transitive reachability over manifest `dependencies`.
- `presenceOf(id) → boolean | undefined`: run time only, from `effectiveState.presenceOf`. When
  `effectiveState.isDegraded()` is true, the caller does not write override rows at all (research
  R-4). It still runs the resolver for the findings.

## 3. Resolution algorithm (pure, deterministic: FR-015)

1. **Origin gate (FR-004).** A source whose origin is not `overlay` gives one `not-overlay-origin`
   finding per file and is otherwise dropped.
2. **Path parse.** If the path is not `i18n/overrides/<t>/<l>.json`, the finding is
   `malformed-file`, reason `unexpected-entry`. If `<l>` is not a supported language, it is
   `malformed-file`, reason `unsupported-language`.
3. **Parse.** A read error gives `malformed-file`, reason `unreadable`. Invalid JSON gives `parse`.
   A schema failure gives `shape`. The **whole file** is skipped (FR-013).
4. **Target.** If `<t>` is not a key of `targets`, the finding is `unknown-target`, once per
   `(module, t)`, and every file for that target is skipped.
5. **Presence (run time only).**
   - An overlay module for which `presenceOf` answers `false` is dropped silently (FR-024). This is
     not a finding.
   - `undefined` (unknown to the presence cache) counts as present.
   - A target for which `presenceOf` answers `false` gives `target-switched-off`, once per
     `(module, t)`, and its overrides **still apply**.
6. **Stale (FR-011).** For each key not an own property of `targets[t].en`, the finding is
   `stale-key`, and the key is not applied.
7. **Precedence (FR-021, R-5).** Group the remaining keys by `(t, l, key)`.
   - With one supplier, that supplier wins.
   - With several, the winner is the supplier that `dependsOn` every other supplier.
   - Failing that, the key gives one `conflict` finding (`modules`: all suppliers, sorted) and is not
     applied.
8. **Placeholders (FR-022).** For each applied key, compare `placeholdersOf(text)` with the shipped
   value: `targets[t][l][key]` if present, else `targets[t].en[key]`.
   - A placeholder present only in the override goes in `unknownPlaceholders`.
   - A placeholder present only in the shipped value goes in `droppedPlaceholders`.
   - If either list is non-empty, the result is one `placeholder-mismatch` finding. The key is
     **applied**.

   An empty value is applied and is never a finding.

`applied` iterates targets, languages and keys in code-point order. `findings` is sorted by
`(module, target ?? '', language ?? '', key ?? '', file ?? '', kind)`.

## 4. Finding shape

```ts
type TranslationOverrideFindingKind =
  | 'not-overlay-origin' | 'malformed-file' | 'unknown-target' | 'target-switched-off'
  | 'stale-key' | 'conflict' | 'placeholder-mismatch';

interface TranslationOverrideFinding {
  kind: TranslationOverrideFindingKind;
  module: string;                 // overlay module, or the shipping module for not-overlay-origin
  target: string | null;          // target module id as written in the path
  language: 'en' | 'pl' | null;
  key: string | null;
  file: string | null;            // module-relative path
  reason?: 'unexpected-entry' | 'unsupported-language' | 'unreadable' | 'parse' | 'shape';
  modules?: string[];             // conflict: every supplier, sorted
  unknownPlaceholders?: string[]; // placeholder-mismatch, sorted
  droppedPlaceholders?: string[]; // placeholder-mismatch, sorted
}
```

The Zod schema `TranslationOverrideFindingSchema` is the source of truth. It is reused by the API
contract (`i18n-api.md`).

## 5. Severity by surface

| Kind | Boot / reload / install | Build check (FR-019) |
| --- | --- | --- |
| `not-overlay-origin` | warning | — (the build walks the overlay tree only) |
| `malformed-file` | warning | **error** |
| `unknown-target` | warning | **error** |
| `target-switched-off` | warning | — (run-time fact) |
| `stale-key` | warning | **error** |
| `conflict` | warning, shipped text kept | **error** (`unordered-translation-override`) |
| `placeholder-mismatch` | warning, override applied | warning (never fails) |

## 6. Log line format (boot, CLI)

```text
[i18n] override <kind>: module "<module>" target "<target>" <language> key "<key>" (<file>)[: <detail>]
[i18n] overrides — applied=<n> targets=<n> findings=<n>
```

The per-finding line omits each absent part. The summary line is printed only when some source or
finding exists (FR-016).
