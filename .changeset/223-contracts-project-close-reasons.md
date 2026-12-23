---
"@endora-commerce/contracts": minor
---

Close reasons of a project (`specs/223-project-value-and-parties/` FR-036 – FR-042). A client that sends and reads none of the new members works as before.

- `CloseProjectBodySchema`: the lost close takes `lossReasonIds` (1 – 50, each once, ids compared without regard to case) beside `lossReasonId`, which becomes optional; given both, they are united, and the union is held to the same 50: the route answers more with `400 VALIDATION_FAILED` at `lossReasonIds`, the port with `422` at the same path. "At least one" is not on the schema — whose options `projectCommandPort` derives with `.omit` — but on the route (`400 VALIDATION_FAILED` at `lossReasonId`, as before) and the port (`422` at the same path). The completed close takes `winReasonIds` (up to 50, each once). `PROJECT_CLOSE_REASONS_MAX` is 50.
- `ProjectCloseInput` gains the same: `lossReasonId?`, `lossReasonIds?` on the lost outcome, `winReasonIds?` on the completed one.
- `ProjectWinReasonSchema` (the dictionary entry shape of `ProjectLossReasonSchema`), `CreateProjectWinReasonBodySchema`, `UpdateProjectWinReasonBodySchema`, `ProjectWinReasonResponseSchema` and `ProjectWinReasonListResponseSchema`, for `…/projects/win-reasons`.
- `ProjectDetailSchema` gains the optional `lossReasons` and `winReasons` (`{ id, name }[]` in list order); `lossReason` is the first of `lossReasons`.
- `ProjectClosedEvent` gains `lossReasonCodes?` and `winReasonCodes?`, and `ProjectCloseHookData` the same as read-only arrays; `lossReasonCode` stays, the first.
- The error codes `PROJECT_WIN_REASON_INVALID` and `PROJECT_WIN_REASON_REQUIRED`.

**Upgrade note — a win reason, once created, is required.** While no win reason is active, completing a project works as before. As soon as an operator adds one, every completion — the admin screen, `POST /api/v1/admin/projects/:id/close` and `projectCommandPort.close` alike — must name at least one in `winReasonIds`, or it is refused with `422 PROJECT_WIN_REASON_REQUIRED`. An integration that completes projects should send `winReasonIds` before an operator creates the first win reason, or be ready to.
