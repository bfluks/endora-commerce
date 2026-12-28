---
"@endora-commerce/contracts": minor
---

Projects: the **override by hand** of a computed project value, all additive. The setting `projects.automatic_values` is **offered from this release**, so the computed-value fields of `ProjectSummary`, `ProjectDetail`, `ProjectLink`, `ProjectRecord` and the analytics envelope are answered on a deployment whose operator turns it on.

- `CreateProjectBodySchema` and `UpdateProjectBodySchema` gain `valueOverride?: boolean`: the explicit choice that puts the manual value in effect on one project (`true`, which needs an amount, given or stored) or returns it to automatic and keeps the amount (`false`). A body that names it while the setting is off is refused. A `value` alone, as before, changes the manual value only.
- `ProjectUpdateHookData.changedFields` may name `valueOverride`: an override set or ended, apart from `value`, the amount or currency entered by hand.
- `PROJECTS_ERROR_CODES` and the platform's `ERROR_CODES` gain `PROJECT_AUTOMATIC_VALUES_OFF` and `PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT` (both `422`).
- `RecordMergeFieldDifference` and the preview schema's fields gain `inEffect?: boolean`: whether the survivor's value of a field is the one in effect, for a host whose field may be shadowed by another figure. Absent says nothing.
- `ProjectVisibilitySettingSchema` (`GET /projects/visibility-setting`) gains `automaticValues?: boolean`, whether the setting is on, so a form offers the choice only then. Absent, from an older server, means off.

**Upgrade note — automatic project values can be turned on.** Nothing changes until an operator turns `projects.automatic_values` on. A client that writes `value` as before keeps working: on an automatic project the amount is kept but no longer the value in effect, and `value` in an answer is the value in effect for the reader, which may be computed or `null` with `valueBasis.unavailable: true`. A client that should put its amount in effect sends `valueOverride: true` with it.
