# Data model: Per-deployment translation overrides

One new table, owned by `_i18n`. No change to `translation_bundles`. Everything else is in-memory
and derived (research R-1, R-10).

## 1. `translation_overrides` (new, `_i18n`)

| Column | Type | Null | Notes |
| --- | --- | --- | --- |
| `module_id` | `varchar(64)` | no | PK part. The **target** module id, as registered (`_i18n` for the chrome bundle, never `core`). |
| `language_code` | `varchar(12)` | no | PK part. `en` \| `pl`. |
| `entries` | `jsonb` | no, default `'{}'` | Applied override texts: key → text (`""` allowed). This is the same shape as `translation_bundles.entries`. |
| `sources` | `jsonb` | no, default `'{}'` | Key → the overlay module id that supplied it. It has the same key set as `entries`. |
| `version` | `bigint` | no | Default `nextval('translation_bundles_version_seq')`: the **shared** sequence (R-1). |
| `updated_at` | `timestamptz` | no | |

- **Primary key** `(module_id, language_code)`. No index beyond it: the table holds at most one row
  per module and language.
- **No foreign key** to `module_registrations`, for the same reason `translation_bundles` has none.
  A target hard-uninstalled and reinstalled keeps its overrides (R-1).
- **Tenancy**: `@GlobalEntity()`, like `TranslationBundle`. Wording is per deployment, not per
  organization (Principle XI: platform-global reference data).
- **Writes**: only the full reconcile (boot, `i18n reload`, **Reload translations**). It upserts
  every `(target, language)` in the resolution and deletes every row not in it. It writes **nothing**
  when presence is degraded (research R-4). It runs as one
  `em.transactional` after the bundle upserts. This is a system-invariant repair, not an operator
  Command: mark it `command-coverage-ignore` as `removeBundlesForModule` does (Principle XIII
  exemption).
- **Never written** by `installBundlesForModule`, by `removeBundlesForModule`, or by the install
  participant.
- **Migration**: one, scaffolded with
  `pnpm --filter backend run migration:new -- --module _i18n --name translation_overrides`
  (`specs/conventions/module-migrations.md`). Create the table only; there is no backfill. `down`
  drops the table.
- **Rollback**: older code ignores the table. Dropping it loses nothing a reload cannot rebuild.

Entity: `packages/modules/_i18n/src/backend/entities/translation-override.entity.ts`,
`TranslationOverride`, exported in `backend/index.ts`'s `entities` array (D-168).

## 2. Read-time merge (in `I18nService`)

For a language `L`, the snapshot is built as follows:

```text
bundles[L]       := translation_bundles rows for L         (shipped)
englishKeys[m]   := own keys of translation_bundles(m, 'en').entries
overrides[L]     := translation_overrides rows for L
merged[m]        := { ...bundles[L][m] } then, for each (k, text) in overrides[L][m]
                    where Object.hasOwn(englishKeys[m], k): merged[m][k] = text
overriddenBy[m]  := the same filter applied to overrides[L][m].sources
version          := max(MAX(bundles.version for L), MAX(overrides.version for L))
exposed id       := exposedBundleNamespace(m)               (_i18n → core)
```

A target with an override row and no bundle row in `L` still gets a `merged[m]` that holds only the
overridden keys. This is the "fills the gap" edge case.

## 3. In-memory types (`packages/contracts/src/translation-overrides.ts`)

| Type | Fields |
| --- | --- |
| `TranslationOverrideSource` | `moduleId` (the module whose tree holds the file), `origin` (`core` \| `package` \| `overlay`), `file` (module-relative, `/`-separated, e.g. `i18n/overrides/crm/en.json`), `content` (`string`, or `{ readError: string }`) |
| `TranslationOverrideTargets` | `ReadonlyMap<moduleId, Partial<Record<SupportedLanguage, TranslationBundleEntries>>>`: the **shipped** bundles of every module the deployment resolves |
| `TranslationOverrideInput` | `sources`, `targets`, `dependsOn(dependent, dependency) → boolean` (transitive), `presenceOf?(moduleId) → boolean \| undefined` (absent = build mode; `undefined` = present, research R-4) |
| `AppliedOverride` | `text`, `source` (overlay module id) |
| `TranslationOverrideResolution` | `applied: Map<target, Map<language, Map<key, AppliedOverride>>>` (iteration order sorted), `findings: TranslationOverrideFinding[]` (sorted, contract §4) |
| `TranslationOverrideFinding` | See `contracts/override-files.md` §4. |

The Key Entities of the spec map to these as follows:
- a **Translation override** is an `AppliedOverride` in `applied`, or a row entry in §1;
- an **Override finding** is a `TranslationOverrideFinding`.
