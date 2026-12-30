# Implementation Plan: Tasks offered to a staff group, a task calendar, and tasks of an Organization

**Branch**: `feat/226-department-tasks` | **Date**: 2026-12-30 | **Spec**: `specs/226-department-tasks/spec.md`
**Design**: `research.md` (decisions R1–R16), `data-model.md`, `contracts/admin-api.md`, `contracts/admin-ui.md`,
`contracts/ports.md`, `quickstart.md`, `tasks.md`

## Summary

Three things grow on the existing Tasks module.

1. **Organization link.** An Organization becomes the fourth kind of linked record, with a tab on its screen and a part
   in Organization merges.
2. **Offers.** `admin_users` gains staff groups. A task without assignees can be offered to one group; the first member
   who accepts becomes the assignee. The task's row lock decides the winner. Whether an offer is live is worked out from
   the assignees themselves, so any code that assigns somebody ends it.
3. **Calendar.** A third view beside list and board: week and month, on the day the due filters use. With people or a
   group chosen, a row per person. The parts that know nothing of events move from CRM to admin-kit.

Dependent custom fields (User Story 6) are designed in short and wait for Q1.

## Technical Context

**Language/Version**: TypeScript (strict), Node ≥ 22
**Primary Dependencies**: existing only: Fastify, MikroORM, Zod, BullMQ, React 19, admin-kit. **None added.**
**Storage**: PostgreSQL. New: `admin_staff_groups`, `admin_staff_group_members`, `task_offers`, `task_offer_answers`; one
index on `tasks`; one widened check on `task_record_links`
**Testing**: Vitest; unit tests beside the code, integration and contract tests in `backend/test/`, screens in
`admin/test/`
**Target Platform**: the backend, its worker, and the admin application. The storefront is not touched
**Performance Goals**: a group's week with 20 people and 300 tasks within 2 s (SC-006); a fixed number of statements per
calendar read
**Constraints**: 45 days and 500 tasks per read; 50 people; accept is decided under one row lock
**Scale/Scope**: tens of groups, about 50 people each; designed for 20 000 tasks and more
**Open**: Q1 blocks PR 6. Q3 blocks PRs 2, 3a, 3b, 3c and 5b, and holds 5a (see *Slicing*)

## Constitution Check

*Checked before research and again after the design.*

| Principle | How the design meets it |
| --- | --- |
| **I. Modular (NN)** | Groups in `admin_users`, everything else in `tasks`. Reads across modules go through ports: `staffGroupReadPort`, `organizationDetailsPort`. The delete guard is a policy point, so `admin_users` does not know `tasks`. No SQL reaches into another module's tables. New edge `tasks → organizations` makes no cycle. |
| **II. API-first** | Every shape is in `packages/contracts/src` first; a contract test per new route. |
| **III. TDD (NN)** | In `tasks.md` a failing test stands before the code it proves; every requirement is traced. |
| **IV. YAGNI, dependencies** | No dependency, event, queue or setting beyond the spec's one. Lead, nesting and visibility by group are not built. |
| **V. TypeScript** | Yes. |
| **VI. Naming (NN)** | *Staff group*, never "department". Tables, entities, actions and codes are in `data-model.md` and `contracts/`. |
| **VII. SEO, performance** | No storefront change. Two performance cases. |
| **VIII. English (NN)** | Code and artefacts in English; Polish only in `pl.json` and the Polish docs. |
| **IX. UI reuse** | List page, pickers, toggle and panel are the kit's. Shared calendar parts move to the kit instead of being written twice. |
| **X. Queue consumers** | One more pass in the existing worker: no data in the job, `skip locked` claims, at most 200 rows a tick. |
| **XI. Tenant isolation (NN)** | Offers are `@RuleScoped` and read only behind the visibility rule. Organizations are read with the caller's reach. Groups are `@GlobalEntity` and hold no tenant data. |
| **XII. Channel scoping (NN)** | Nothing here is content of a sales channel. |
| **XIII. Command Bus (NN)** | Every write is a Command with before and after states. Offer states hold ids and codes. Only the exhausted flag skips the audit: it is worked out, nobody did it. |
| **XIV. Custom fields** | A type is a custom field, no code. PR 6 extends custom fields in general, not tasks. |
| **XV. Overlay** | Dictionaries, statuses, types and members of groups are configuration (Q21). |
| **XVI. Palette** | New static routes `/staff-groups` and `/staff-groups/new` have actions. |
| **XVII. Toggleable (NN)** | `tasks` keeps its switch; an off-state test for each new surface. Staff groups join `admin_users`, which is locked on: justified in research R1 and below. |

**Verdict: PASS**, with one entry in *Complexity Tracking*. No clarification is open for PRs 1, 4a and 4b.

## Project Structure

### Documentation (this feature)

```text
specs/226-department-tasks/
├── spec.md, checklists/requirements.md
├── plan.md, research.md, data-model.md, quickstart.md, tasks.md
└── contracts/  admin-api.md, admin-ui.md, ports.md
```

### Source code touched

```text
packages/contracts/src/
├── tasks.ts                      links, offers, calendar, filters, codes      PR 1 3a 3b 4b 5a 5b
├── staff-groups.ts               NEW: API, port, policy point                 PR 2 3a
├── admin-preferences.ts          calendar view, calendarPeople                PR 4b 5a 5b
└── custom-fields.ts              showWhen                                     PR 6
packages/modules/tasks/src/
├── manifest.ts
├── migrations/                   check (1), offers (3a), index (4b)
├── backend/
│   ├── index.ts
│   ├── entities/                 task-offer, task-offer-answer                NEW 3a
│   ├── commands/                 task-link-merge-reassign (NEW 1), task-offer-commands (NEW 3a)
│   ├── merge/                    organization-merge-participant               NEW 1
│   ├── routes/                   routes.offers (NEW 3a), routes.calendar (NEW 4b), routes.tasks, routes.settings
│   ├── services/                 record-link-service, owner-read-permissions, task-service, task-commands,
│   │                             task-transition-service, task-reassignment, task-access, task-notifier,
│   │                             organization-link-reader (NEW 1), task-offer-visibility, offer-service,
│   │                             offer-eligibility, offer-sweep-service (NEW 3a), calendar-service (NEW 4b)
│   └── workers/tasks-reminders-worker.ts                                      PR 3a
└── admin/
    ├── index.ts, pages/, lib/task-filters.ts, lib/task-view-address.ts (NEW 4b)
    ├── components/offers/        NEW 3b
    ├── components/calendar/      NEW 4b
    └── zones/                    OrganizationTasksTab, organization-task-count NEW 1
packages/modules/admin_users/src/
├── manifest.ts, migrations/                                                   PR 2
├── backend/entities, services, routes.staff-groups.ts                         NEW 2
└── admin/pages/StaffGroupsPage.tsx, StaffGroupEditPage.tsx                    NEW 2
packages/admin-kit/src/components/calendar/, components/view-mode-toggle/, lib/  PR 4a 4b 5a
packages/modules/crm/src/admin/   imports from admin-kit                       PR 4a
packages/modules/custom_fields/                                                PR 6
packages/demo-composition/src/tasks.ts, packages/modules/admin_users/src/backend/demo/
backend/test/{contract,integration,perf}/, admin/test/modules/, admin/test/admin-kit/
```

## Pull-request slicing

| PR | Content | Needs | Q3? | Off-state safe because |
| --- | --- | --- | --- | --- |
| **1** | Organization link, tab, prefill, filter, merge | — | no | the tab and the merge step belong to `tasks` |
| **4a** | Calendar parts from CRM to admin-kit; nothing visible changes | — | no | no surface |
| **4b** | *My week* and month on *Tasks* and *My tasks*; *no due date* filter | 4a; after 1 (same files) | no | routes and views belong to `tasks` |
| **5a** | Rows for chosen people; the choice is remembered | 4b | **held** until the answer, unless the owner says otherwise | same |
| **2** | Staff groups: screen, API, port | — | **waits** | `admin_users` cannot be off |
| **3a** | Offers: rules, API, history, sweep, delete guard | 2; after 1 (same files) | **waits** | participant and worker pass are skipped |
| **3b** | Offers on the screens; *My tasks* part; bell; status on acceptance | 3a | **waits** | same |
| **3c** | Marks and filters on list, board, tab | 3b | **waits** | same |
| **5b** | Group choice; row *Offered, not accepted* | 5a, 2, 3a | **waits** | same |
| **6** | Dependent custom fields | Q1 | no | general, in `custom_fields` |

**What changed against the provisional slicing.** The group calendar is split. Rows for chosen people (5a) use neither
groups nor offers, so they do not depend on what a department is. The spec holds back all of User Story 5,
and the product owner holds 5a with it until Q3 is answered, unless the owner says otherwise.

**Order.** 1 and 4a run side by side: they share no source file. Then 4b. After the answer to Q3: 2, 3a, 3b,
3c, 5b in a row, with 5a beside 2 or before 5b. If the owner releases 5a earlier, it follows 4b.

**Files that several PRs change.** Do not build two of these PRs at the same time on them:
`packages/contracts/src/tasks.ts`, `tasks/src/backend/services/task-service.ts`, `tasks/src/admin/lib/task-filters.ts`,
`tasks/i18n/{en,pl}.json`, `tasks/docs/tasks.md` and its Polish page, `backend/src/db/migrations-registry.generated.ts`,
the upgrade notes page of the release.

**3a without 3b.** After 3a offers exist only through the API, and nobody is told. The new right appears in the role
editor. That is safe and short-lived; 3a and 3b should land in one release.

**FR-024, "in every view".** The part *Offered to my groups* stands above whichever view is on the screen. 3b places it so.
If 4b is merged already, 3b tests it above the calendar; if not, 4b does. Both have the task.

## Wiring notes

- A new reader of a rule-scoped table goes into `TASK_ACCESS_READERS` with its reason, or
  `task-visibility-seam.test.ts` fails.
- `SWITCHABLE_CHECK` in `record-link-service.ts` is a `Record<Exclude<TaskLinkKind, 'order'>, …>`. It stops compiling with
  the fourth kind; `organization` is excluded there, because its owner cannot be switched off.
- Offer Commands: lock the task first, then the offer. Always in this order.
- Eligibility asks `createTaskAudience(...).maySee` with the task as if it were published. Otherwise a draft's offer would
  look empty.
- No `catch` around a port. Presence of the bell is asked first.
- Whether the move on acceptance is possible is decided inside the accept Command, after the task lock. It is a question
  with an answer, not a move that throws (research R7).
- `today` in the shared calendar frame is a prop. A frame that asks the browser is a defect for tasks (FR-036).
- `seenOfferId` is sent by every screen of ours that assigns or changes a status while an offer is shown: `TaskFacts.tsx`,
  `TaskDetail.tsx`, `TaskBoard.tsx`. It travels with an assignee change alone.
- A refusal that `updateTask` can meet is checked before its first Command; its Commands commit one by one.
- A route that answers a number about a task or project asks first whether the caller may see it.
- The open row of a dead offer still holds the unique index. End it before inserting the next one, in the same Command.
- After a contract change run `pnpm run build:packages`; after a migration `composer:generate`.
- CI on a pull request does not run integration and contract tests. Each PR's verification task runs the named ones
  locally, with at most 2 workers.

## Risks

| Risk | Handling |
| --- | --- |
| The answer to Q3 is a role or a department field | Only the inside of `staffGroupReadPort` and PR 2's screen change. PRs 3a to 5b use the port. |
| A future writer of assignees forgets to end the offer | The live rule ends it for every reader; a static test names the writer; the sweep closes the row. |
| Extracting calendar parts changes CRM | CRM's tests are not edited in 4a, except their import paths. A walk of CRM's calendar is in `quickstart.md`. |
| Eligibility is slow for a large project check | It runs on offer, decline and in the sweep, never per listed task. |
| `check:release-intent` refuses a new member of `TaskLinkKind` or `AdminListViewMode` | Then PR 1 or 4b needs a ruled break; find out early, at the contract task. |
| Building the index on `tasks` blocks writes for a moment | Said in the upgrade notes. |
| A name of an Organization reaches somebody who may not read it | One reader function for picker, link, prefill and filter; tests with a control reader who sees it. |

## Complexity Tracking

| What | Why needed | Simpler way rejected because |
| --- | --- | --- |
| Growth of `admin_users`, a module that cannot be switched off | A group is a set of administrators; FR-009 wants it to work while Tasks is off | A switchable module adds a second off-state to every offer, and a switch that would be dangerous once visibility depends on groups (research R1). |

No new runtime dependency.

## Handoff

- `product-owner`: run `speckit-analyze` again on `spec.md`, `plan.md` and `tasks.md`.
- `security-engineer`: read R5, R7, R9, R13 as a threat model: accept with *View tasks* only, counts as an oracle, names of
  Organizations.
- Implementation starts with PR 1 and PR 4a, after analyze is clean.
