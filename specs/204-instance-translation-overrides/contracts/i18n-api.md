# Contract: `_i18n` API, CLI and port changes

All shapes are Zod schemas in `packages/contracts/src/admin-i18n.ts` (Principle II). Every addition
is optional and **omitted when empty**, so a deployment with no override file sends byte-identical
payloads (FR-016). Research: R-9, R-10.

## 1. `GET /api/v1/admin/i18n/bundles` (E-1): no shape change

`bundles[<namespace>]` now carries the merged strings (data-model §2). `version` is the greater of
the two tables' maxima. An admin SPA holding an older version refetches as it does today (FR-008).

## 2. `POST /api/v1/admin/i18n/reload` (E-4), `settings:write`: unchanged gate

New `I18nReloadResponseSchema` (the route returned an inline type until now):

```ts
{
  installed: number; skipped: number; failed: number;          // unchanged
  overrides?: number;                                          // applied keys, all targets and languages; omitted when 0
  overrideFindings?: TranslationOverrideFinding[];             // omitted when empty
}
```

`registerI18nAdminRoutes`' `reload` dependency returns `I18nReconcileResult`, which gains the same
two fields. `packages/admin-kit/src/i18n/language-storage.ts` `reloadBundles()` returns the schema's
type.

## 3. `GET /api/v1/admin/i18n/coverage` (E-3), `settings:read`: unchanged gate and query

```ts
I18nCoverageLanguage += {
  overrides?: Array<{ overlayModuleId: string; count: number }>;   // from translation_overrides.sources; sorted by id; omitted when none
}
I18nCoverageResponse += {
  overrideFindings?: TranslationOverrideFinding[];                 // on-demand dry run (R-10); omitted when empty
}
```

- The static `missingKeys` scan runs over the **merged** entries. A Polish override that fills a gap
  stops being counted as missing (spec edge case).
- A `module` filter applies to findings by `target`, or by `module` when `target` is null. A
  `language` filter applies to findings by `language`.

## 4. CLI

- **`_i18n reload`**: after the existing lines, one line per finding to `err`, then the summary line
  (`override-files.md` §6). The exit code is unchanged: 1 only when a bundle `failed`.
- **`_i18n coverage`**: `--json` prints the payload of §3. The table form prints a per-module
  `overridden` column and a findings section after the table, only when they are non-empty.
  `--strict` keeps its meaning: findings do not change the exit code.

## 5. New port: `AdminI18nOverrideReadPort`

```ts
/** The applied override text of one key, or null when none applies. Pure, synchronous. */
export type TranslationOverrideLookup = (moduleId: string, key: string) => string | null;

/**
 * Container name: `adminI18nOverrides`. Owner: `_i18n`.
 * The applied overrides of one language, from the snapshot `translate()` reads: one freshness
 * probe per call. Never logs a miss.
 */
export interface AdminI18nOverrideReadPort {
  overridesFor(language: SupportedAdminLanguage): Promise<TranslationOverrideLookup>;
}
```

- Registered with `ctx.di.providePort('adminI18nOverrides', …)` over the same `I18nService` singleton,
  so it answers from the same snapshot. It fails closed when `_i18n` is off, like `adminI18nService`.
- The lookup takes the registered id, `_i18n` included. The alias to `core` is internal.
- **Each consumer calls `overridesFor('en')` once per response**, never once per field.
- Consumers (FR-020):
  1. `packages/platform/src/lifecycle/module-text.ts`: `localizeModuleListItem` gains an optional
     `overrides?: TranslationOverrideLookup` argument. The route that lists modules
     (`packages/platform/src/lifecycle/backend.ts`) fetches the lookup once with
     `lazyPort<AdminI18nOverrideReadPort>(ctx, 'adminI18nOverrides')` and passes it to every item.
     For `en`, each field answers the non-empty override, else the manifest text. A throw while
     fetching answers the manifest text, so the route stays ungated.
  2. `transactional_emails`' `declaredText`: the same rule for `transactionalEmails.<code>.<field>`
     of `email.ownerModule`. The lookup is fetched once per list or detail response.
  3. `cms` `localizeSeededHook`: the same rule for `seededHooks.<code>.<field>`, only while the
     stored value still equals the seed (an operator's edit is untouched). The lookup is fetched
     once per hook list.
- Non-English readers keep calling `translate()`, which already returns merged text.

## 6. Boot

`_i18n` `runReconcile` returns the extended `I18nReconcileResult` and logs per
`override-files.md` §6, through `ctx.log`. Its placement at plugin attach is unchanged
(`reconcile-timing.test.ts`).
