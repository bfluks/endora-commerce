# Feature Specification: Per-deployment translation overrides

**Feature Branch**: `feat/204-instance-translation-overrides`
**Created**: 2026-12-08
**Status**: Draft — clarify rounds 1 – 2 answered by the owner (2026-12-08); round 3 found nothing material — clarify exhausted; analyze (2026-12-08) amended H-1, H-2, H-4 – H-7 and raised Q-8
**Input**: Owner decision of 2026-12-08 (variant A): a deployment can override the translation
strings of any module, core included, without patching packages. A per-deployment overlay module
(feature 057) ships override files; at load and reload they take precedence over the target
module's own strings; they survive a reload and an upgrade; an override that no longer matches
anything is reported, never a boot failure; the languages are the supported admin languages
(`en`, `pl`), and an override for one language does not change the other.

## Context

Measured on `origin/master` at the branch point (2026-12-08). Paths are relative to the
repository root.

- **The promise already exists in writing and nothing implements it.**
  `packages/modules/_i18n/CHANGELOG.md` tells "a deployment that overrides these strings" to
  review them, calls a release "Breaking for translation overrides of
  `@endora-commerce/mod-i18n`", and says that after a key was removed "any deployment override of
  them is now inert and can be deleted". `docs/docs/upgrading-an-instance/0.114.0.md` has two
  entries beginning "For deployments that override translations". `packages/modules/cms/CHANGELOG.md`
  and `packages/modules/quote_requests/CHANGELOG.md` speak the same way. Today the only way to
  change a shipped string is to edit the module's `i18n/<lang>.json`, which in an instance means
  patching an installed package — what Principle XV forbids. This feature makes those sentences
  true.
- **Where a module's strings come from.** Each module that declares `manifest.i18n.bundlesDir`
  ships `i18n/en.json` (required) and `i18n/pl.json`, flat `key → string` maps with `{name}`
  placeholders (`packages/modules/_i18n/docs/i18n.md`). The `_i18n` module reads them at boot, on
  `i18n reload` (CLI) and on **Reload translations** (`POST /api/v1/admin/i18n/reload`), and when a
  module is installed (`packages/modules/_i18n/src/manifest.ts` `onModuleInstalled`;
  `src/backend/services/bundle-reconciler.ts`; `src/backend/cli/reload.ts`). The module list it
  walks is the composition's registry: core, the deployment's overlay modules and installed
  packages. A bundle that fails to load is logged and skipped at boot and reload, and aborts an
  install.
- **The chrome bundle has two names.** `_i18n`'s own bundle is stored under the module id `_i18n`
  and served to every reader under the namespace `core`
  (`i18n-service.ts` `exposedBundleNamespace`). Changelogs call it "`@endora-commerce/mod-i18n`".
- **Placeholders are `{name}` only.** Both resolvers substitute `{name}` from the params and
  leave an unmatched placeholder in the text literally (`i18n-service.ts` `interpolate`,
  `packages/admin-kit/src/i18n/interpolate.ts`). No shipped English bundle uses ICU plural or
  select syntax (grep of `packages/modules/*/i18n/en.json`).
- **Coverage diagnostic.** `GET /api/v1/admin/i18n/coverage` (`settings:read`) reports per module
  and language the missing and English-fallback keys.
- **An overlay module's own `i18n/` holds only `<lang>.json` files.** The loader reads the
  `.json` entries of the bundles directory and ignores subdirectories. The overlay build mirrors
  each overlay module's `i18n/*.json` into the compiled instance and refuses a file it cannot
  classify (`packages/cli/src/build-overlays/index.ts`, D-218).
- **A switched-off module's strings are still served.** `_i18n` removes a module's strings only
  on a hard uninstall; switching a module off or a soft uninstall leaves them.

### Which surfaces read a module's strings (verified)

Every surface below resolves through the `_i18n` service's lookup over the loaded strings, so an
override that changes what that lookup answers reaches all of them:

| Surface | Evidence |
| --- | --- |
| Admin UI — every string a screen or the command palette reads from a bundle; admin notifications, which carry a `key` and `params` the admin translates | `GET /api/v1/admin/i18n/bundles` (`routes.admin.ts`); `packages/contracts/src/admin-notifications.ts:27-40` |
| Error envelope sentence (`error.message`) for admin and buyer requests | `packages/platform/src/kernel/i18n/error-envelope-options.ts` `translateErrorMessage` |
| Storefront pages that show the backend's `error.message` | e.g. `storefront/app/(commerce)/cart/page.tsx:577`, `storefront/lib/api/client.ts:204` |
| Module names, descriptions and lock reasons on the modules screen (non-English only, see below) | `packages/platform/src/lifecycle/module-text.ts` |
| Backend-composed prose: invoice labels and line names, order and organization prose, admin search provider labels, custom field value errors, forms and returns notifications, quote request and PWA push notifications, e-mail variable sample values | `invoices/src/backend/index.ts:155`, `orders/src/backend/orders-prose.ts:54`, `organizations/.../organizations-prose.ts:68`, `admin_search/.../search-service.ts:261`, `custom_fields/.../custom-field-value.service.ts:262`, `forms/.../notification-dispatch.ts:271`, `returns/.../dispatch.ts:449`, `quote_requests/.../channel-adapters.ts:521`, `pwa/.../status-push-composer.ts:139`, `transactional-email.service.ts:617` |

**Not reached**, by construction:

- **Strings in no bundle.** An admin literal still on the `HARDCODED_STRINGS_BASELINE` ledger
  (`pnpm --filter backend run i18n:hardcoded -- --strict`), and backend prose still written as a
  literal (for example the `check:default-language-prose` ledger under
  `backend/scripts/ledgers/non-english-defaults/`; `specs/conventions/module-i18n.md`), cannot be overridden until it is moved into its module's
  bundle. A deployment renaming a term will find some occurrences there; moving them into the
  bundle is ordinary i18n debt work in core, not part of this feature.

- Storefront UI strings — compiled in-tree under `storefront/lib/i18n/messages/`, not read from
  module bundles.
- Operator content — transactional e-mail subjects and bodies, document templates (the PDF
  renderer in `document_templates/src/backend/rendering/` performs no bundle lookup), CMS pages,
  order status names. These are edited by the operator, not overridden.
- **Three English shortcuts.** For an English reader the backend returns the manifest's sentence
  without consulting the bundle: module name, description and lock reason
  (`module-text.ts:52`), transactional e-mail names and descriptions
  (`transactional-email.service.ts:327`) and seeded CMS hooks (`cms/.../seed-hooks.ts:77`). An
  English override of those keys is inert there today; this feature changes that (Q-6, FR-020).

## Clarifications

### Session 2026-12-08 (owner, clarify round 1)

- **Constitution** — the owner signs off a MINOR amendment of Principle XV adding "declared
  translation overrides" to the bounded overridable surface (FR-018).
- **Q-1** Build check vs boot? → The deployment's build-time check **fails** on a stale key or an
  unknown target; boot, reload and install only **warn** (FR-011, FR-012, FR-019).
- **Q-2** Two overlay modules override one key? → The **dependent** overlay module wins (its
  manifest `dependencies` name the other, transitively); a pair that nothing orders **fails the
  build**, and at run time the key keeps the target's **shipped** text and is reported (FR-021).
- **Q-3** Placeholder mismatch? → An override that uses a placeholder the shipped string lacks is
  **refused** (the shipped text stays); one that only **drops** a placeholder is **applied**; both
  are reported. *Superseded by Q-7 (round 2): both are applied and reported (FR-022).*
- **Q-4** Declaration and audit? → **Fixed path** only, no manifest declaration; every override
  is recorded in the deployment's divergence report under a **new divergence kind** (FR-002,
  FR-023).
- **Q-5** Carrying overlay module switched off? → Its overrides **stop applying** at the next load
  or reload, and apply again at the next load or reload after it is switched on (FR-024).
- **Q-6** English shortcuts? → **In scope**: English overrides reach module names, descriptions
  and lock reasons, transactional e-mail names and descriptions, and seeded CMS hooks (FR-020).
- **Assumptions A-1 – A-3 stand**: installed packages may be targets; the chrome bundle is
  targeted as `_i18n`; an empty override value is refused. *A-3 reversed by Q-7 (round 2).*

### Session 2026-12-08 (owner, clarify round 2)

- **Q-7** Which other findings fail the build? Owner, in gist: *"block only what completely breaks
  the build; an empty value is not necessarily an error; an unknown placeholder doesn't really
  bother us."* **Recorded as the coordinator read it — the owner may correct this reading:**
  - a **malformed override file** (not parseable, or not a flat map of non-empty keys to strings,
    or a language outside `en`/`pl`) **fails the build check**, and at load is skipped and
    reported (FR-013, FR-019);
  - an **empty override value** is **allowed** and applied as an empty string; it is not a finding
    (reverses A-3);
  - an **unknown placeholder** is a **warning only and the override is applied**; a dropped
    placeholder likewise. Both are reported in the boot and reload output and the coverage
    diagnostic (FR-022; softens Q-3);
  - **Q-1 is kept as answered**: the owner chose explicitly that stale keys, unknown targets and
    unordered conflicts fail the build check and only warn at boot, reload and install.

### Session 2026-12-08 (clarify round 3)

No material ambiguity remains in the coverage taxonomy; clarify is exhausted.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — A deployment renames a domain term across modules (Priority: P1)

A deployment's sales team calls a CRM "opportunity" an "offer". Its integrator writes override
files in one overlay module for the `crm` module and for the few others that name the term
(`projects`, `tasks`, `custom_fields`, `admin_search`, `quote_requests`), in English and Polish —
about 200 strings. After the next deploy every admin screen, palette entry, notification and
error sentence that used those keys says "offer". No package is patched.

**Why this priority**: it is the whole feature; without it the published upgrade notes describe
a capability that does not exist.

**Independent Test**: an overlay module of a test deployment overrides one key of a core module in
both languages; an English and a Polish admin both see the override, and the same key of a module
not targeted is unchanged.

**Acceptance Scenarios**:

1. **Given** an overlay module ships an English override of `crm`'s key `K`, **When** the backend
   boots, **Then** an English-language admin reading `crm`'s strings gets the override's text for
   `K` and the shipped text for every other `crm` key.
2. **Given** the same overlay ships only an English override of `K`, **When** a Polish-language
   admin reads `K`, **Then** they get `crm`'s shipped Polish text (an override for one language
   never changes another).
3. **Given** an override of an `errors.<CODE>` key of the module that owns `CODE`, **When** a
   request fails with `CODE` in that language, **Then** the error envelope's `message` is the
   override's text and `error.code` is unchanged.
4. **Given** an override of a key with placeholder `{number}` whose override text also uses
   `{number}`, **When** the string is rendered with params, **Then** the placeholder is filled as
   in the shipped string.
5. **Given** an override of a key of the chrome bundle (served as `core`), **When** the admin SPA
   reads `core`, **Then** it gets the override.

---

### User Story 2 — Overrides survive reload and upgrade (Priority: P1)

The operator presses **Reload translations**, or runs `i18n reload`, or the instance upgrades a
module package whose new release changes a string the deployment overrides. The deployment's
wording stays.

**Why this priority**: an override that one reload or upgrade silently undoes is worse than none —
the deployment's wording would flip back without anyone deciding it.

**Independent Test**: with an override in place, run each of: restart, CLI reload, the admin
reload endpoint, and a reinstall of the target module; after each, the overridden key still
answers the override.

**Acceptance Scenarios**:

1. **Given** an override of `crm`'s `K`, **When** the operator presses **Reload translations**,
   **Then** `K` still answers the override and open admin sessions pick it up as they pick up any
   reloaded string (no sign-out).
2. **Given** an override of `K`, **When** the target module is installed again or upgraded and its
   new release changes the shipped text of `K`, **Then** `K` answers the override.
3. **Given** the integrator edits the override text of `K`, **When** the deployment is rebuilt and
   the operator reloads (or the backend restarts), **Then** `K` answers the new override text.
4. **Given** the integrator deletes the override of `K` (or the whole override file, or the
   overlay module), **When** the backend next loads or reloads strings, **Then** `K` answers the
   target module's shipped text again.

---

### User Story 3 — Stale or misdirected overrides are reported, never fatal (Priority: P2)

An upgrade removes or renames a key a deployment overrides, or an override names a module the
deployment does not have. The instance keeps booting; the operator and the integrator can see
exactly which overrides no longer apply.

**Why this priority**: the changelogs already promise that a removed key leaves the override
"inert"; the platform has to say so where it can be seen, instead of the override vanishing
silently.

**Independent Test**: an overlay overrides one existing key and one key the target does not have;
boot succeeds, the existing key is overridden, the other is reported in the boot log, the reload
output and the coverage diagnostic.

**Acceptance Scenarios**:

1. **Given** an override of a key the target module's English strings do not contain, **When** the
   backend boots or reloads, **Then** boot and reload complete, a warning names the overlay module,
   the target module, the language and the key, the key is not added to the target's strings, and
   the coverage diagnostic lists it as a stale override.
2. **Given** an override file for a target module id the deployment does not resolve, **When** the
   backend boots or reloads, **Then** boot and reload complete and a warning names the overlay
   module and the unknown target.
3. **Given** a release note says a key was removed, **When** a deployment that overrode it
   upgrades, **Then** the stale-override report names that key, so the note's "move it to the new
   key" can be acted on from what the instance shows.
4. **Given** the same stale key or unknown target, **When** the deployment's build-time check runs,
   **Then** it fails and names the overlay module, the target, the language and the key (FR-019).

---

### User Story 4 — Divergence is auditable (Priority: P3)

A reviewer or operator can see, for one deployment, which modules' strings it overrides and how
many keys per language, without reading the override files.

**Why this priority**: Principle XV requires every override to be enumerable; the number of
overridden keys is also what an upgrade review is sized by.

**Independent Test**: the deployment's report lists each (overlay module, target module,
language, key count), and a deployment with no overrides lists none.

**Acceptance Scenarios**:

1. **Given** a deployment with overrides for `crm` and `projects`, **When** its divergence report
   is generated, **Then** it carries one translation-override entry per (overlay module, target
   module), owned by the target module, with the languages and key counts, and
   `check:divergence` requires a reason for each in the deployment's `divergence.ts`.
2. **Given** bare core or a deployment with no override files, **When** the report is generated,
   **Then** it has no translation-override entry and is identical to before this feature, except
   that the report's list of recorded divergence kinds names the new kind once (amended at
   analyze, H-5).

---

### Edge Cases

- **Stale key after an upgrade** — reported (US-3), never applied, never fatal.
- **Target module absent** from the deployment (omitted, not installed, or a mistyped id) —
  reported, never fatal (US-3 scenario 2).
- **Target module switched off** — its strings are still served today, so its overrides keep
  applying; switching it back on needs no reload. The override is not stale; it is reported as
  targeting a switched-off module (FR-012), as the owner decision requires.
- **Overlay module carrying the overrides is switched off** — its overrides stop applying at the
  next load or reload; the target's shipped text answers (FR-024).
- **Two overlay modules override the same key of the same target in the same language** —
  never resolved by silent last-wins (Principle XV). The dependent module wins; an unordered pair
  fails the build and, at run time, keeps the shipped text and is reported (FR-021).
- **Placeholder mismatch** — an override that uses a `{name}` the shipped string does not have
  would render `{name}` literally, because nothing supplies it; an override that drops a
  placeholder the shipped string has silently loses that value. Both are applied and reported
  with the key and the placeholder names (FR-022); neither fails the build. The comparison is
  with the shipped string **of the same language**, or the English one where the target has none
  in that language.
- **Malformed override file** — not valid JSON, not a flat map of non-empty keys to strings, or
  a file for a language outside `en`/`pl`: the file is skipped as a whole, the target keeps its
  shipped strings, a warning names the file and the reason, and boot and reload complete. Other
  override files, and every module's own strings, load as usual. The build check fails on it
  (FR-019).
- **Empty override value** (`""`) — allowed: applied as an empty string, not a finding
  (Q-7; a deployment may blank a label on purpose).
- **Override of an error-envelope sentence** — applies (US-1 scenario 3). `error.code` and the
  HTTP status never change. An override with an unknown placeholder is applied (FR-022), so the
  sentence shows that placeholder literally; the finding says so. An empty override yields an
  empty `message`, never the placeholder `moduleId.key`.
- **Override of a key that is missing from the target's Polish strings** — a Polish override of a
  key that exists in the target's English strings is applied: it fills the gap, and the coverage
  diagnostic stops counting it as missing for Polish.
- **The chrome bundle** — an override targets it by its module id `_i18n` (FR-003); the name
  `core` is reported as an unknown target, so there is one name for one bundle (assumption A-2).
- **An installed package as the target** — allowed (assumption A-1).
- **English shortcuts** — an English override of a module's name, description or lock reason,
  a transactional e-mail's name or description, or a seeded CMS hook reaches the English reader
  (FR-020). A seeded CMS hook an operator has edited is operator content and stays as written.
- **Upgrade that makes an override stale** — the instance's next build fails until the override
  is moved or deleted (FR-019); an instance running the old build keeps booting and warns.
- **No overrides** — off-state, FR-016.

## Requirements *(mandatory)*

### Functional Requirements

**Declaring overrides**

- **FR-001**: A deployment MUST be able to override translation strings of any module the
  deployment resolves — core, its own overlay modules and installed packages — from an overlay
  module of its own (`backend/src/apps/<deployment>/modules/<id>/` in this repository,
  `apps/<deployment>/modules/<id>/` in an instance), without changing any file of the target
  module.
- **FR-002**: Override files MUST sit at a fixed path inside the overlay module, proposed as
  `i18n/overrides/<targetModuleId>/<lang>.json`, each a flat map of the target's keys to the
  replacement text in that language, in the same shape as a module's own bundle. The path is the
  whole declaration: the manifest names no targets (Q-4).
- **FR-003**: An override MUST name its target by the target's module id. The chrome bundle is
  named `_i18n`; readers that know it as `core` see the override under `core`.
- **FR-004**: Only a module the platform discovered in the deployment's overlay MAY override
  another module's strings. A core module or an installed package that ships files at the same
  path MUST have them ignored and reported ("Trust follows origin", Principle XV).
- **FR-005**: The languages an override may carry MUST be exactly the supported languages
  (`en`, `pl`). An override file for one language MUST NOT change any other language, and no
  override language is required to accompany another.

**Applying overrides**

- **FR-006**: Wherever the target module's strings are loaded — at boot, on `i18n reload`, on
  **Reload translations**, and when the target module is installed, reinstalled or upgraded — an
  applicable override MUST take precedence over the target's shipped text for that key and
  language.
- **FR-007**: Every reader of a module's strings through the `_i18n` lookup MUST see the
  overridden text: the Admin UI, the error envelope's `message`, and backend-composed prose and
  notifications (*Context*, verified surfaces). Readers outside that lookup (storefront UI
  catalogue, operator content) are not changed by this feature.
- **FR-008**: An open admin session MUST pick up added, changed or removed overrides after a
  reload exactly as it picks up a changed shipped string, without signing out.
- **FR-009**: Removing an override (the key, the file, or the overlay module) MUST restore the
  target's shipped text at the next load or reload. No override text may remain stored once its
  source is gone.
- **FR-010**: Override files MUST reach a built instance: the overlay build ships them with the
  overlay module's other runtime files, and a build MUST NOT refuse them as unclassified.

**Reporting**

- **FR-011**: An override is **stale** when its key is absent from the target module's English
  strings. A stale override MUST NOT be added to the target's strings, MUST NOT fail boot, reload or
  install, and MUST be reported with the overlay module, target module, language and key.
- **FR-012**: An override for a target module id the deployment does not resolve, or for a target
  module that is switched off, MUST NOT fail boot, reload or install and MUST be reported with the
  overlay module, the target id and which of the two it is. Override files ignored under FR-004
  MUST be reported with the module that ships them.
- **FR-013**: A malformed override file or entry (edge cases) MUST be skipped without affecting
  any other file or any module's own strings, and reported with the file and the reason.
- **FR-014** *(amended at analyze, H-6: on the **Reload translations** screen the output is one
  warning line saying how many overrides have findings and pointing to the coverage diagnostic;
  the findings themselves are listed only in the reload response and the diagnostic)*: The findings of FR-004, FR-011 – FR-013, FR-021 and FR-022 MUST appear in three places: a
  warning in the boot log, the output of `i18n reload` and of **Reload translations**, and the
  coverage diagnostic (`GET /api/v1/admin/i18n/coverage`), which MUST also say, per target module
  and language, how many keys are overridden and by which overlay module.
- **FR-015**: The order in which overrides apply MUST be deterministic: identical modules and
  override files produce identical strings and identical findings on every boot and reload.

- **FR-019**: The deployment's build-time check (`check:divergence` / `overlay:check` in this
  repository, `endora generate` in an instance) MUST fail on a stale override (FR-011), an
  override of a target id the deployment does not resolve (FR-012), and an unordered conflict
  (FR-021), and on a malformed override file (FR-013), naming each. A target that is only
  switched off is a run-time fact and is not a build finding. Placeholder findings (FR-022) and
  empty values never fail the build.

**Precedence and validity**

- **FR-020** *(amended at analyze, H-4: an empty English override on these surfaces answers the
  declared text, as an empty Polish entry already does there today — a list row is never blank)*:
  For an English reader, a module's name, description and lock reason, a
  transactional e-mail's name and description, and a seeded CMS hook still holding its seeded
  text MUST answer an English override of their key when one applies, and the manifest's or seed's
  English otherwise — exactly as today when there is no override.
- **FR-021** *(amended at analyze, H-1, H-2: generalised from two suppliers to any number; see
  the paragraph after the list)*: When two overlay modules override the same key of the same target in the same
  language, the module whose manifest `dependencies` name the other, directly or transitively,
  MUST win. When neither depends on the other, the build MUST fail (FR-019) and at run time the
  key MUST answer the target's shipped text and be reported as a conflict naming both modules.
- **FR-022**: An override whose `{name}` placeholders differ from the shipped string's (same
  language, else English) — using one the shipped string lacks, or omitting one it has — MUST be
  applied and reported as a warning naming the key and the placeholders. An empty override value
  MUST be applied and is not a finding.
- **FR-023**: Every applied override MUST be recorded in the deployment's divergence report
  (feature 107) as an entry of a new divergence kind, one per (overlay module, target module),
  owned by the target module, carrying its languages and key counts and a reason in the
  deployment's `divergence.ts`, reconciled both ways by `check:divergence` like every other kind.
- **FR-024**: Overrides of an overlay module that is switched off MUST stop applying at the next
  load or reload, and MUST apply again at the next load or reload after it is switched on.

**Off-state**

- **FR-016**: A deployment with no override files, and bare core with no deployment, MUST behave
  exactly as before this feature: identical strings served, identical reload results, identical
  coverage findings, no new log lines.

**Documentation**

- **FR-017**: `packages/modules/_i18n/docs/i18n.md` MUST document how a deployment overrides
  strings (path, shape, languages, precedence, findings), and `specs/conventions/overlay-modules.md`
  MUST list the override path in its fixed-names table. The existing changelog and upgrade-note
  wording ("a deployment that overrides translations") MUST then be accurate as written.

**Governance**

- **FR-018**: The merge request delivering this feature MUST amend
  `.specify/memory/constitution.md` Principle XV by its amendment procedure (*Governance*): add
  "declared translation overrides" to the "Bounded overridable surface" list, with one paragraph
  stating their bounds — only the deployment's overlay overrides (origin, not declaration); a
  stale key or unknown target fails the build and only warns at load; conflicts resolve by the
  dependency graph and an unordered pair fails the build; every override is in the divergence
  report — plus a Sync Impact Report, a dependent-template review, and the version 4.9.0 → 4.10.0
  (MINOR, owner sign-off 2026-12-08). Nothing that complied with 4.9.0 stops complying.

### Key Entities

- **Translation override** — (overlay module, target module id, language, key, text). Belongs
  to the overlay module that ships it; never stored as the target's own.
- **Override finding** — (kind: stale key | unknown target | target switched off | not an
  overlay origin | malformed file or entry | conflict | placeholder mismatch; overlay or shipping
  module, target module, language, key or file, reason).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A deployment overrides about 200 keys across six modules in two languages with no
  change to any package file, and every overridden key answers the override on every admin screen
  that reads it, in the language it was written for.
- **SC-002**: After each of restart, CLI reload, **Reload translations** and a target module
  reinstall, 100% of applicable overrides still apply.
- **SC-003**: Every stale key, unknown target and malformed file in a test deployment appears in
  the boot log, the reload output and the coverage diagnostic, and boot succeeds.
- **SC-004**: With no override files the served strings for both languages are byte-identical to
  those served before the feature (off-state proof).
- **SC-005**: A test deployment with a stale key, an unknown target, an unordered conflict and a
  malformed override file
  fails its build-time check with one finding for each.

## Out of Scope

- An admin UI editor for translations, or overrides stored in the database and edited at run
  time (a possible later feature).
- Adding a language beyond `en` and `pl`.
- Storefront UI strings (the compiled catalogue under `storefront/lib/i18n/messages/`) and
  storefront CMS content.
- Operator content: e-mail templates, document templates, CMS pages, order status names.
- Overriding a module's manifest data other than translated text (names in navigation order,
  permissions, settings values).
- Adding new keys to a module's namespace.

## Assumptions

Defaults chosen by the specify pass; A-1 and A-2 confirmed by the owner on 2026-12-08, A-3
reversed in round 2.

- **A-1** — an installed package's module may be a target: the owner's "any module" is read
  plainly, and the deployment owns its wording whatever ships the string. The restriction of
  FR-004 is on who overrides, not on what is overridden.
- **A-2** — the chrome bundle is targeted only as `_i18n`; `core` is an unknown target.
- **A-3** — *reversed by the owner (Q-7)*: an empty override value is applied, not refused.
- The deployment's integrator writes override files in the repository of the instance and
  deploys them with a build; the operator's part is at most pressing **Reload translations**.
- Override files are small (hundreds of keys); loading them adds no perceptible boot time.
- Overriding is wording, not access control: no permission code is added, and the existing
  `settings:read` / `settings:write` gates of coverage and reload are unchanged.
- Switching an overlay module on or off does not by itself reload strings; the change shows at
  the next boot or reload (FR-024), as the owner's answer to Q-5 states.

## Amendments at analyze (2026-12-08)

Recorded by the product owner from the architect's holes H-1 – H-7 (`research.md`), using decisions
already taken; none changes what the owner answered.

- **H-1 — any number of suppliers (FR-021).** When several overlay modules override one key of one
  target in one language, the winner is the supplier whose manifest `dependencies` reach every
  other supplier, directly or transitively. If no supplier reaches all the others, every pair the
  dependency graph does not order is a conflict: the build fails, and at run time the key answers
  the target's shipped text and the conflict is reported naming the suppliers.
- **H-2 — switched-off suppliers (FR-021, FR-024).** At load, an overlay module that is switched
  off is removed before precedence is decided, so it neither wins nor causes a conflict. The build
  cannot see activation and judges every supplier in the tree.
- **H-3** — open, Q-8 below.
- **H-4 — empty English override on the FR-020 surfaces.** Answers the declared English (module
  name, description, lock reason; e-mail name, description, reason; seeded CMS hook). Everywhere
  else an empty override is applied as `""` (Q-7).
- **H-5 — divergence report off-state (US-4 scenario 2).** Amended in place: the list of recorded
  kinds gains the new kind's name once in every report; nothing else changes.
- **H-6 — Reload translations screen (FR-014).** Amended in place. Whether the screen change ships
  in this feature is a scope question the coordinator has put to the owner separately.
- **H-7** — US-3 scenarios renumbered in order.
- **Unreadable installed package at build.** When the instance's build cannot read an installed
  package's bundle, an override of that package is reported as a build **warning** naming the
  reason, not as an unknown target: the target exists, and the load re-judges it (FR-019 is about
  targets the deployment does not have).

## Open Questions

Q-1 – Q-7 are answered (*Clarifications*). Analyze raised one:

- **Q-8 — Principle XV wording for "applied at load" (H-3).** XV's bullet "Deterministic,
  build-time resolution" says overrides resolve at build/composition time, "not at runtime". This
  design decides and fails closed at build, and applies the override files when strings load and
  reload, re-deriving the same answer. Options:
  (a) keep that bullet unedited and state the rule only in the new translation-override paragraph
  (the plan's R-15 text);
  (b) also add one sentence to that bullet: translation overrides are decided and checked at build
  and applied from the built files at load and reload — so the principle no longer reads as
  forbidding what this feature does;
  (c) resolve fully at build (the build emits the merged texts and the load only copies them),
  which costs more and still needs a load step.
