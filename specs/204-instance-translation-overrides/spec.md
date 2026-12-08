# Feature Specification: Per-deployment translation overrides

**Feature Branch**: `feat/204-instance-translation-overrides`
**Created**: 2026-12-08
**Status**: Draft — specify complete; clarify round 1 pending (Q-1 – Q-6 below)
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
  English override of those keys is inert there today; see Q-6.

## Clarifications

None yet. Q-1 – Q-6 are open (*Open Questions*).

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
   module and the unknown target. [NEEDS CLARIFICATION: whether the deployment's build check
   errors or warns on the same finding — Q-1]
3. **Given** a release note says a key was removed, **When** a deployment that overrode it
   upgrades, **Then** the stale-override report names that key, so the note's "move it to the new
   key" can be acted on from what the instance shows.

---

### User Story 4 — Divergence is auditable (Priority: P3)

A reviewer or operator can see, for one deployment, which modules' strings it overrides and how
many keys per language, without reading the override files.

**Why this priority**: Principle XV requires every override to be enumerable; the number of
overridden keys is also what an upgrade review is sized by.

**Independent Test**: the deployment's report lists each (overlay module, target module,
language, key count), and a deployment with no overrides lists none.

**Acceptance Scenarios**:

1. **Given** a deployment with overrides for `crm` and `projects`, **When** its divergence is
   reported, **Then** each target appears with the overlay module that overrides it.
   [NEEDS CLARIFICATION: whether this is a recorded divergence kind in the committed divergence
   report, or only the coverage diagnostic — Q-4]

---

### Edge Cases

- **Stale key after an upgrade** — reported (US-3), never applied, never fatal.
- **Target module absent** from the deployment (omitted, not installed, or a mistyped id) —
  reported, never fatal (US-3 scenario 2).
- **Target module switched off** — its strings are still served today, so its overrides keep
  applying; switching it back on needs no reload. The override is not stale; it is reported as
  targeting a switched-off module (FR-012), as the owner decision requires.
- **Overlay module carrying the overrides is switched off** — [NEEDS CLARIFICATION: Q-5].
- **Two overlay modules override the same key of the same target in the same language** —
  never resolved by silent last-wins (Principle XV). [NEEDS CLARIFICATION: Q-2]. Whatever the
  answer, boot never fails on it, the outcome is the same on every boot, and it is reported.
- **Placeholder mismatch** — an override that uses a `{name}` the shipped string does not have
  would render `{name}` literally, because nothing supplies it; an override that drops a
  placeholder the shipped string has silently loses that value. [NEEDS CLARIFICATION: Q-3 — which
  of these are applied, refused or only reported]. Either way the finding is reported with the
  key and the placeholder names.
- **Malformed override file** — not valid JSON, not a flat map of non-empty keys to strings, or
  a file for a language outside `en`/`pl`: the file is skipped as a whole, the target keeps its
  shipped strings, a warning names the file and the reason, and boot and reload complete. Other
  override files, and every module's own strings, load as usual.
- **Empty override value** (`""`) — refused like a malformed entry for that key (the shipped
  text stays) and reported (assumption A-3).
- **Override of an error-envelope sentence** — applies (US-1 scenario 3). `error.code` and the
  HTTP status never change. An override text that a placeholder check would refuse (Q-3) leaves
  the shipped sentence, never the placeholder `moduleId.key`.
- **Override of a key that is missing from the target's Polish strings** — a Polish override of a
  key that exists in the target's English strings is applied: it fills the gap, and the coverage
  diagnostic stops counting it as missing for Polish.
- **The chrome bundle** — an override targets it by its module id `_i18n` (FR-003); the name
  `core` is reported as an unknown target, so there is one name for one bundle (assumption A-2).
- **An installed package as the target** — allowed (assumption A-1).
- **English shortcuts** — an English override of a module's name, description or lock reason,
  a transactional e-mail's name or description, or a seeded CMS hook is inert on the screens
  listed in *Context*. [NEEDS CLARIFICATION: Q-6]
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
  replacement text in that language, in the same shape as a module's own bundle.
  [NEEDS CLARIFICATION: Q-4 — whether the manifest must also declare the targets]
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
  [NEEDS CLARIFICATION: whether the deployment's build-time check fails on FR-011/FR-012 findings —
  Q-1]
- **FR-013**: A malformed override file or entry (edge cases) MUST be skipped without affecting
  any other file or any module's own strings, and reported with the file and the reason.
- **FR-014**: The findings of FR-004 and FR-011 – FR-013, and of Q-2/Q-3, MUST appear in three places: a
  warning in the boot log, the output of `i18n reload` and of **Reload translations**, and the
  coverage diagnostic (`GET /api/v1/admin/i18n/coverage`), which MUST also say, per target module
  and language, how many keys are overridden and by which overlay module.
- **FR-015**: The order in which overrides apply MUST be deterministic: identical modules and
  override files produce identical strings and identical findings on every boot and reload.

**Off-state**

- **FR-016**: A deployment with no override files, and bare core with no deployment, MUST behave
  exactly as before this feature: identical strings served, identical reload results, identical
  coverage findings, no new log lines.

**Documentation**

- **FR-017**: `packages/modules/_i18n/docs/i18n.md` MUST document how a deployment overrides
  strings (path, shape, languages, precedence, findings), and `specs/conventions/overlay-modules.md`
  MUST list the override path in its fixed-names table. The existing changelog and upgrade-note
  wording ("a deployment that overrides translations") MUST then be accurate as written.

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

Defaults chosen by the specify pass; each may be vetoed in clarify.

- **A-1** — an installed package's module may be a target: the owner's "any module" is read
  plainly, and the deployment owns its wording whatever ships the string. The restriction of
  FR-004 is on who overrides, not on what is overridden.
- **A-2** — the chrome bundle is targeted only as `_i18n`; `core` is an unknown target.
- **A-3** — an empty override value is refused for that key; a blank label is never the intended
  rename.
- The deployment's integrator writes override files in the repository of the instance and
  deploys them with a build; the operator's part is at most pressing **Reload translations**.
- Override files are small (hundreds of keys); loading them adds no perceptible boot time.
- Overriding is wording, not access control: no permission code is added, and the existing
  `settings:read` / `settings:write` gates of coverage and reload are unchanged.
- **Principle XV's bounded overridable surface does not list translation strings today.** If the
  owner confirms this feature, the plan carries a MINOR constitution amendment adding
  "declared translation overrides" to that list, as feature 189 did for policy participants.
  That amendment is the owner's (Q-1).

## Open Questions

Raised by the specify pass, for clarify round 1. Recommendations are in the hand-off, not here.

- **Q-1 — build-time strictness vs "never a boot failure".** Principle XV says a stale or
  unknown override target MUST fail the build. The owner's decision says a stale override is
  reported, never a boot failure. XV also says overrides resolve at build/composition time,
  while these apply when strings are loaded and reloaded. Does the deployment's build-time check (`overlay:check` /
  `endora generate`) error, warn, or not look at translation overrides? And does the owner
  approve the XV amendment?
- **Q-2 — two overlay modules, one key.** Which one applies: decided by the dependency graph
  (the dependent wins), by an order declared in the deployment's `divergence.ts`, or refused
  (the build fails and at run time the shipped text stays)?
- **Q-3 — placeholder mismatch.** For an override that uses a placeholder the shipped string
  lacks, and one that drops a placeholder the shipped string has: apply and report, refuse (keep
  the shipped text) and report, or a different rule per direction?
- **Q-4 — declaration and audit.** Fixed path only, or must the overlay manifest also list the
  target modules? Is an override a recorded kind in the committed divergence report, or only in
  the coverage diagnostic?
- **Q-5 — overlay module switched off.** Do its overrides keep applying (as a switched-off
  module's own strings do today), or stop at the next reload?
- **Q-6 — English shortcuts.** Should this feature make English overrides reach module names,
  descriptions and lock reasons, transactional e-mail names and descriptions, and seeded CMS
  hooks (by consulting the bundle for English too), or record them as a known limit?
