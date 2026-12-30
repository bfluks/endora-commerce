---
description: "Task list for feature 226 — tasks offered to a staff group, a task calendar, tasks of an Organization"
---

# Tasks: Tasks offered to a staff group, a task calendar, and tasks of an Organization

**Input**: `specs/226-department-tasks/` — `spec.md`, `plan.md`, `research.md` (R1–R16), `data-model.md`, `contracts/`.

**Tests** are required (Constitution III). A test task stands before the code it proves and is **seen failing first**. Each
test names the defect it would catch and sits at one layer: the cheapest that can catch it. No test repeats another
layer, checks copy, a manifest literal or a type. A claim that something is absent has a control where it is present.

- **[P]** can run beside its neighbours (other files, nothing unfinished needed) · **[USn]** user story of `spec.md`
- Paths: `CON/` = `packages/contracts/src/`, `TK/` = `packages/modules/tasks/src/`, `TKP/` = `packages/modules/tasks/`,
  `AU/` = `packages/modules/admin_users/src/`, `AUP/` = `packages/modules/admin_users/`, `KIT/` = `packages/admin-kit/src/`,
  `CRM/` = `packages/modules/crm/src/`, `BT/` = `backend/test/`, `AT/` = `admin/test/`,
  `UP/` = `docs/docs/upgrading-an-instance/` (the page of the release being built, and its Polish page)
- *Pin* = `pnpm --filter backend run docs:translations:pin` after a Polish page follows its English one.
- Tests run locally with at most 2 workers.

## Shipping: phases → pull requests

| PR | Tasks | Needs | Waits for an answer |
| --- | --- | --- | --- |
| **1** Organization link | T001–T028 | — | no |
| **4a** Shared calendar parts | T100–T109 | — | no |
| **4b** My week and month | T200–T226 | 4a, 1 | no |
| **5a** Rows for people | T300–T317 | 4b | no (released by the owner, 2026-12-30) |
| **2** Staff groups | T400–T422 | — | **Q3** |
| **3a** Offers: rules and API | T500–T534, T514a, T518a | 2, 1 | **Q3** |
| **3b** Offers on the screens | T600–T624 | 3a | **Q3** |
| **3c** Marks and filters | T700–T711 | 3b | **Q3** |
| **5b** The group's week | T800–T813 | 5a, 2, 3a | **Q3** |
| **6** Dependent fields | T900–T913 | — | **Q1** |

```text
1 ──┬──> 4b ──────> 5a ──────┐
4a ─┘                        ├──> 5b
                             │
Q3 ─────> 2 ──> 3a ──┬───────┘
                     └──> 3b ──> 3c
Q1 ──> 6
```

**First increment**: PR 1 alone is useful. PRs 1 and 4a may be built at the same time; their source files are disjoint.

---

## PR 1 — Tasks of an Organization (US1)

### Phase 1.1 — Contract, schema, reading an Organization

- [x] T001 [P] [US1] Failing cases in `CON/tasks.test.ts`: a link target of kind `organization` parses in create, link, list,
  count and board queries; a lookup option parses with and without `personal` and `organization`.
- [x] T002 [US1] Extend `CON/tasks.ts` per `contracts/admin-api.md` §1; `pnpm run build:packages`.
- [x] T003 [US1] Failing case in `BT/integration/tasks/migration.test.ts`: after migrating, a link of kind `organization` is
  stored and one of an unknown kind is refused; `down()` then `up()` works with an Organization link present.
- [x] T004 [US1] Migration `--module tasks --name organization_links` per `data-model.md` §1; `composer:generate`; commit the
  registry.
- [x] T005 [US1] Failing `TK/backend/services/organization-link-reader.test.ts`: the reach table (all, excluded, allowed
  set, none) decides which of three Organizations is answered; a search widens its window until the page is full; without
  either read code nothing is asked of the port; a deleted and a merged-away one are not linkable; a personal one is marked.
- [x] T006 [US1] Implement `TK/backend/services/organization-link-reader.ts` over `organizationDetailsPort`, `orgConstraintFor()`
  and `orgInScope()`; add the check `customers:read` or `customers:manage` to `owner-read-permissions.ts`; add
  `organizations` to `dependencies` in `TK/manifest.ts`; wire it in `TK/backend/index.ts`.

**Verification**: T001 (contract parsing), T003 (database check), T005 (reach and read right, unit).

### Phase 1.2 — Linking, listing, prefilling

- [x] T007 [US1] Failing cases in `BT/integration/tasks/record-links.test.ts`: linking an Organization twice leaves one link and
  one history entry; the same `422` for missing, merged-away, out-of-reach and unreadable; the 21st link is refused; a reader
  without the read right gets `available: false` and no name, while a control reader gets the name; unlinking works for one who
  cannot read it; the audit entry of link and unlink names the kind and id and no Organization name; for a sales representative and three
  Organizations a link has a name exactly when `GET /admin/organizations/:id` answers them `200`.
- [x] T008 [US1] Implement in `TK/backend/services/record-link-service.ts`: `assertLinkable`, `linksOf`, `records`, `record` for the
  kind `organization`; exclude it from `SWITCHABLE_CHECK`; do not touch `reference-service.ts`.
- [x] T009 [US1] Failing cases in `BT/contract/tasks/tasks-count.contract.test.ts`: tasks filtered by an Organization are
  exactly the directly linked ones, not that of its order or branch; a task in a project the reader may not see is neither
  listed nor counted, and a control reader gets it.
- [x] T010 [US1] Make the filter accept the kind in `TK/backend/services/task-service.ts` and the routes, if T009 still fails.
- [x] T011 [US1] Failing cases in `BT/integration/tasks/record-links.test.ts`: the lookup of one order, quote request and
  opportunity by id answers its Organization to a reader who may read it, and leaves it out for one who may not; with CRM off
  the lookup answers nothing.
- [x] T012 [US1] Implement the `organization` part of `record()` in `record-link-service.ts` and `record-owners.ts`.

**Verification**: T007, T011 (integration, real database), T009 (contract).

### Phase 1.3 — Merge

- [x] T013 [US1] Failing `BT/integration/tasks/organization-merge-participant.test.ts` with `expectMergeParticipant`: a task
  linked to both ends with one link to the survivor; one linked to the loser follows; a repeated batch changes nothing; the
  preview counts the loser's links; a link made to the loser while the merge runs is refused; with Tasks off the step waits and
  is done after switching on.
- [x] T014 [US1] Implement `TK/backend/commands/task-link-merge-reassign.command.ts`,
  `TK/backend/merge/organization-merge-participant.ts`; declare it in `TK/manifest.ts` (`freeze: 'guarded'`); call
  `assertMergeWritable` before both inserts; remove the entity's `no-host-reference` comment.

**Verification**: T013. Run `check:merge-participation`, `check:module-boundary`, `check:port-catches`.

**Checkpoint — review of the backend block** (`code-reviewer`, `security-engineer`): names of Organizations, reach, merge.

### Phase 1.4 — Screens

- [x] T015 [P] [US1] Failing `AT/modules/tasks/organization-tab.test.tsx`: the tab lists open and closed tasks and shows the
  number of open ones; without `tasks:read` the tab is absent, with it present; *Add task* only with `tasks:write`.
- [x] T016 [US1] Implement `TK/admin/zones/OrganizationTasksTab.tsx`, `organization-task-count.ts`, the registration in
  `TK/admin/index.ts` (id `tasks.linked`), and the kind in `TasksPanel.tsx`.
- [x] T017 [US1] Failing `AT/modules/tasks/TaskCreate.prefill.test.tsx`: opened from an order, the form sends both links; after
  *Remove* on the Organization, only the order; when the lookup fails the form still saves the order's link; from an
  Organization, that one.
- [x] T018 [US1] Implement removable prefilled links in `TK/admin/pages/TaskCreate.tsx`.
- [x] T019 [US1] Failing cases in `AT/modules/tasks/RecordFilters.test.tsx`: Organization can be picked as a link and as a
  filter; a personal one carries its mark in words; the filter is written to and read from the address.
- [x] T020 [US1] Implement in `TK/admin/components/LinkedRecordsSection.tsx`, `RecordFilter.tsx`, `RecordFilters.tsx`,
  `lib/linkable-kinds.ts`; texts in `TKP/i18n/en.json` and `pl.json`.

**Verification**: T015, T017, T019 (screen tests). Run `check:admin-zones`, `check:bundle-pairing`.

**Checkpoint — review of the UI block** (`designer`, `code-reviewer`).

### Phase 1.5 — Finish

- [x] T021 [US1] Extend `BT/integration/tasks/off-state.test.ts`: with Tasks off the Organization's tab is not offered; on again
  the links are unchanged.
- [x] T022 [P] [US1] `TKP/docs/tasks.md` and its Polish page: links to Organizations, the tab, merges; one sentence in
  `packages/modules/organizations/docs/organization-merge.md` and its Polish page; pin both.
- [x] T023 [P] [US1] Changesets for `@endora-commerce/contracts` and the tasks package (minor): the fourth link kind.
- [x] T024 [P] [US1] `UP/`: code with a full `switch` or `Record` over `TaskLinkKind` needs a case; module authors who link
  tasks may now use Organizations; Polish page; pin.
- [x] T025 [US1] Type-check the packages that use `TaskLinkKind` (`tasks`, `projects`, `crm`, `orders`, `quote_requests`).
- [x] T026 [US1] Run `check:module-docs`, `check:docs-translations`, `check:error-translations`, `check:release-intent`.
- [x] T027 [US1] Run the named integration and contract tests of this PR locally; paste the result into the pull request.
- [x] T028 [US1] Walk `quickstart.md` § PR 1 in English, Polish and at 390 px.

**Verification**: T021 (off-state), T027, T028.

---

## PR 4a — Shared calendar parts (US4), no visible change

- [ ] T100 [US4] Failing `KIT/components/calendar/date-math.test.ts`: move the cases of `CRM/admin/lib/calendar/date-math.test.ts`
  that concern day keys (weeks from Monday, month of six weeks, shift over a year's end, the two days of a clock change).
  CRM's file keeps the cases about its entries.
- [ ] T101 [US4] Create `KIT/components/calendar/date-math.ts` and `day-labels.ts` from CRM's `date-math.ts` and `format.ts`;
  CRM's files import them and keep what concerns entries and hours.
- [ ] T102 [US4] Move `SegmentedRadio.tsx` to `KIT/components/calendar/` and `use-narrow-screen.ts` to `KIT/lib/`; export both;
  change CRM's imports.
- [ ] T103 [US4] Failing `AT/admin-kit/calendar-frame.test.tsx`: the frame marks and goes to the `today` it is **given**, not the
  browser's; a date being typed navigates once; each of loading, empty and error is said in words, and *Retry* calls back.
- [ ] T104 [US4] Create `KIT/components/calendar/CalendarFrame.tsx` from CRM's `EventCalendar.tsx`; its texts in the `core`
  bundle, `packages/modules/_i18n/i18n/en.json` and `pl.json`.
- [ ] T105 [US4] Failing `AT/admin-kit/calendar-month-table.test.tsx`: a day with five entries shows three and "+2", which
  names that day to its callback; seven column headers; the table has a caption.
- [ ] T106 [US4] Create `KIT/components/calendar/CalendarMonthTable.tsx` from CRM's `MonthView.tsx`.
- [ ] T107 [US4] CRM's `EventCalendar.tsx` and `MonthView.tsx` use the two; remove CRM's unused texts. CRM's tests
  (`AT/modules/crm/CalendarPage.test.tsx`, `EventCalendar.test.tsx`, `events-tab.test.tsx`) pass **with no change but import paths**.
- [ ] T108 [P] [US4] Changesets: `@endora-commerce/admin-kit` (minor: calendar parts), `@endora-commerce/mod-i18n`
  (patch: texts), the CRM package (patch, no change in use).
- [ ] T109 [US4] Run the kit's and CRM's calendar tests, the lints and `check:bundle-pairing`; walk `quickstart.md` § PR 4a.

**Verification**: T100 (unit), T103 and T105 (components), CRM's own screen tests unchanged (T107).

**Checkpoint — review** (`code-reviewer`, `designer`): CRM looks and behaves the same.

---

## PR 4b — My week and month (US4)

### Phase 4b.1 — Filter, index, endpoint

- [x] T200 [P] [US4] Failing cases in `CON/tasks.test.ts`: the calendar query refuses a reversed range, 46 days, and accepts 45;
  `noDueDate` parses in every filter query. In `CON/admin-preferences.test.ts`: `calendar` is accepted as a view; a query with a range or with a view
  alone parses, half a range does not.
- [x] T201 [US4] Extend `CON/tasks.ts` (§4 of `contracts/admin-api.md`) and `CON/admin-preferences.ts`; build the packages.
- [x] T202 [US4] Migration `--module tasks --name due_on_index` (`data-model.md` §4); `composer:generate`; commit the registry.
- [x] T203 [US4] Failing cases in `BT/contract/tasks/tasks-list.contract.test.ts`: `noDueDate=true` answers only tasks without a
  due date, on the list, *My tasks* and the count; with it absent both kinds are answered.
- [x] T204 [US4] Implement `noDueDate` in `#filters` of `TK/backend/services/task-service.ts`.
- [x] T205 [US4] Failing `BT/integration/tasks/calendar.test.ts`, first half: a task due 23:30 and one due 00:30 in the Tasks zone
  are on the days the due filter finds them on, with the process in another zone; a week and a month with a clock change have each day and
  each task once;
  within a day no time first, then by time; the answer carries the zone's name and its today; a changed zone setting changes both; a read
  without a range answers the server's own week or month and names its days.
- [x] T206 [US4] Second half: only open tasks by default, closed ones when the filter asks; own drafts and private tasks are
  marked; a task the reader may not see is neither an item nor in a count, and a control reader sees it; 501 tasks answer 500 and
  `truncated`; each count equals the length of the list that the query of `contracts/admin-api.md` §4 opens, with a closed undated task
  present and also when the reader filters by `dueTo`; the
  number of statements is the same for 5 and for 50 tasks.
- [x] T207 [US4] Implement `TK/backend/services/calendar-service.ts` on the list's conditions and `TK/backend/routes/routes.calendar.ts`;
  list the reader in `TASK_ACCESS_READERS`.

**Verification**: T203 (contract), T205 and T206 (integration, real database: days, visibility, counts, limits).

**Checkpoint — review of the backend block** (`code-reviewer`, `security-engineer`, `database-engineer`).

### Phase 4b.2 — The calendar itself

- [x] T208 [P] [US4] Failing `AT/admin-kit/view-mode-toggle.test.tsx`: three modes when three are given; list and board when
  none are, so CRM's screens do not offer a calendar.
- [x] T209 [US4] `KIT/components/view-mode-toggle/ViewModeToggle.tsx` takes `modes`; `common.viewMode.calendar` in
  `packages/modules/_i18n/i18n/en.json` and `pl.json`.
- [x] T210 [US4] Failing `TK/admin/lib/task-view-address.test.ts`: `view` in the address wins over the remembered view;
  without it the remembered one applies; a broken date reads as none; the links of the two counts are the queries of
  `contracts/admin-api.md` §4, with and without an earlier `dueTo`; a task's link leads back to the same view, date and filters.
- [x] T211 [US4] Implement `TK/admin/lib/task-view-address.ts`; add `noDueDate` to `lib/task-filters.ts`.
- [x] T212 [US4] Failing `AT/modules/tasks/TaskCalendar.test.tsx`: rendered with props alone, outside any *Tasks* address, it asks
  the server for the given range, or by view alone when no date is given, and draws each task on the answered day (not the browser's); overdue, draft and private are
  said in words; no control changes a date; the cut at 500 is announced; loading, empty and error are in words.
- [x] T213 [US4] Implement `TaskCalendar.tsx`, `TaskWeek.tsx`, `TaskCalendarEntry.tsx` in `TK/admin/components/calendar/` on the kit's
  frame and month table; read functions in `TK/admin/api.ts`.
- [x] T214 [US4] Failing cases in the same file at 390 px: a list of days, each a heading, for the week and the month; entries
  come in the order of time in the document.
- [x] T215 [US4] Implement `TaskDayList.tsx`.

**Verification**: T210 (unit), T208, T212, T214 (components).

### Phase 4b.3 — On *Tasks* and *My tasks*

- [x] T216 [US4] Failing `AT/modules/tasks/task-calendar-view.test.tsx`: choosing *Calendar* is remembered for that screen
  only; a link with `view=week` shows the week and saves nothing; opening a count shows the list and saves nothing; filters
  and a saved view apply in the calendar; *+2 more* opens that day's week.
- [x] T217 [US4] Implement `TaskCalendarView.tsx`; use it in `TK/admin/pages/TasksPage.tsx` and `MyTasksPage.tsx`.
- [x] T218 [US4] *No due date* under *More filters* in `TaskFilters.tsx`, and in `hiddenFilterCount`; a failing case first in
  `TK/admin/lib/task-filters.hidden.test.ts`.
- [ ] T219 [US4] If PR 3b is merged: a failing case that *Offered to my groups* stands above the calendar of *My tasks*, then the
  code. If not, T617 does it.
- [x] T220 [P] [US4] Texts in `TKP/i18n/en.json` and `pl.json`, with the zone sentence and plural forms.
- [x] T221 [P] [US4] Demo: in `packages/demo-composition/src/tasks.ts` some tasks fall on the current week, one with a time;
  a case in its `tasks.test.ts` that holds on every weekday of installation.

**Verification**: T216, T219 (screens), T218 (unit), T221 (unit).

**Checkpoint — review of the UI block** (`designer`, `code-reviewer`): keyboard, screen reader, 390 px.

### Phase 4b.4 — Finish

- [x] T222 [US4] `BT/perf/tasks/calendar.perf.test.ts`: a week and a month among 20 000 tasks; the plan uses the new index.
  Measured locally 2026-12-30: week p95 33 ms, month p95 60 ms; both plans a bitmap scan of `tasks_due_on_index`
  (without it: `tasks_status_due_on_index` for the week, a sequential scan for the month).
- [x] T223 [US4] Extend `BT/integration/tasks/off-state.test.ts`: the calendar's address answers as absent with Tasks off; a
  remembered calendar does no harm and is there again.
- [x] T224 [P] [US4] Docs of tasks in both languages, pin: the calendar, and how to set up a type (a single-choice custom field of
  tasks, offered as a filter and on the board card, and who may filter by it; FR-049); changesets (contracts, admin-kit, tasks, minor; `@endora-commerce/mod-i18n`,
  patch); `UP/`: the third view mode for code over `AdminListViewMode`, and the index that blocks writes for a moment.
- [x] T225 [US4] Run the named integration and contract tests locally, the docs and release checks; result in the pull request.
- [x] T226 [US4] Walk `quickstart.md` § PR 4b.

**Verification**: T222 (performance), T223 (off-state), T225, T226.

---

## PR 5a — Rows for chosen people (US5)

It uses neither groups nor offers. The owner released it on 2026-12-30, before the answer to Q3.

### Phase 5a.1 — Server

- [ ] T300 [P] [US5] Failing cases in `CON/tasks.test.ts` and `CON/admin-preferences.test.ts`: 50 people parse and 51 do not;
  `person` with `assignee` is refused; an unreadable stored `calendarPeople` reads as empty and the other preferences survive.
- [ ] T301 [US5] Extend `CON/tasks.ts` and `CON/admin-preferences.ts`; build the packages.
- [ ] T302 [US5] Failing cases in `AU/backend/services/admin-preference-document.test.ts`: saving a choice for one list keeps
  another list's; `null` forgets one.
- [ ] T303 [US5] Implement `calendarPeople` in `AU/backend/services/admin-preference-document.ts` and `admin-preference-service.ts`.
- [ ] T304 [US5] Failing cases in `BT/integration/tasks/calendar.test.ts`: a person with no task is in `people`; a task with
  two chosen assignees is one item that names both; the two counts per person equal that person's lists; a person who is
  deactivated or lost *View tasks* is left out and counted in `dropped`; a task hidden from the reader is in no row and no
  count, with a control reader; the number of statements is the same for 2 and 50 people.
- [ ] T305 [US5] Implement `person` in `calendar-service.ts`.
- [ ] T306 [US5] Failing case in `BT/integration/tasks/person-lookup.test.ts`: the calendar's lookup finds an active holder of *View
  tasks* who has no task, and not one without the permission.
- [ ] T307 [US5] Implement `GET /tasks/lookups/calendar-people` in `person-lookup-service.ts` and `routes.calendar.ts`.

**Verification**: T302 (unit), T304 and T306 (integration).

**Checkpoint — review of the backend block** (`code-reviewer`, `security-engineer`).

### Phase 5a.2 — Screen

- [ ] T308 [US5] Failing `AT/modules/tasks/task-calendar-people.test.tsx`: a row per person with a row header, also for one with
  no tasks; a task with two assignees in both rows; the month names the assignees; at 390 px a section per person; the
  sentence about hidden tasks is the same with and without tasks; dropped people are announced.
- [ ] T309 [US5] Implement `TaskPeopleWeek.tsx` and the rows in `TaskDayList.tsx` and `TaskCalendar.tsx`.
- [ ] T310 [US5] Failing cases: a choice made on the screen is saved; an address with other people shows them and saves nothing;
  back on the list the assignee filter is as it was; while people are chosen the calendar does not send `assignee`.
- [ ] T311 [US5] Implement `CalendarPeoplePicker.tsx`, `person` in `task-view-address.ts`, the preference hook in
  `KIT/lib/admin-preferences/`, and the use in `TaskCalendarView.tsx` on *Tasks* only.
- [ ] T312 [P] [US5] Texts in both languages.

**Verification**: T308, T310 (screens).

**Checkpoint — review of the UI block** (`designer`, `code-reviewer`).

### Phase 5a.3 — Finish

- [ ] T313 [US5] Extend `calendar.perf.test.ts`: 20 people and 300 tasks among 20 000, within the budget of SC-006.
- [ ] T314 [P] [US5] Docs in both languages, pin; changesets (contracts, admin-kit, admin_users, tasks); `UP/`: the new preference key.
- [ ] T315 [US5] Extend `off-state.test.ts`: with Tasks off the remembered choice is kept and harmless.
- [ ] T316 [US5] Run the named tests and checks locally; result in the pull request.
- [ ] T317 [US5] Walk `quickstart.md` § PR 5a.

**Verification**: T313, T315, T316, T317.

---

## PR 2 — Staff groups (US2) — **waits for Q3**

### Phase 2.1 — Data, Commands, port

- [ ] T400 [P] [US2] Failing `CON/staff-groups.test.ts`: a name without English is refused; 201 members are refused; a patch
  with nothing is refused.
- [ ] T401 [US2] `CON/staff-groups.ts` per `contracts/admin-api.md` §2 and `contracts/ports.md` §1; export; build the packages.
- [ ] T402 [US2] Migration `--module admin_users --name staff_groups` and the entities `AdminStaffGroup`, `AdminStaffGroupMember`
  in `AU/backend/entities/` (`data-model.md` §2); `composer:generate`; commit the registry.
- [ ] T403 [US2] Failing `BT/integration/admin_users/staff-groups.test.ts`: a person is in two groups; two editors each adding a
  person both succeed; adding twice changes nothing and records nothing; a deactivated person is not counted and counts again
  when reactivated; a deleted group is gone from the list and its name is still answered by id; an unknown person is refused and
  nothing is written; each change has one audit entry with the ids of the people.
- [ ] T404 [US2] Implement `AU/backend/services/staff-group-commands.ts` and `staff-group-service.ts`.
- [ ] T405 [US2] Failing cases in the same file for the port: `memberIds` leaves out the inactive; `groupIdsOf` includes an archived
  group and not a deleted one; `search` finds a Polish name and never an archived group.
- [ ] T406 [US2] Implement and register `staffGroupReadPort` in `AU/backend/services/staff-group-read-port.ts`, `AU/backend/index.ts`.
- [ ] T407 [US2] Failing case: the permissions and the visible tasks of a person are the same before and after joining a group.

**Verification**: T400 (contract parsing), T403, T405, T407 (integration).

### Phase 2.2 — API

- [ ] T408 [US2] Failing `BT/contract/admin_users/staff-groups.contract.test.ts`: every route refuses a caller without
  `staff_groups:manage` and answers one who holds it; archive and restore twice are `200`; a deleted group is `404`.
- [ ] T409 [US2] Implement `AU/backend/routes.staff-groups.ts`; permission, palette actions and error code in `AU/manifest.ts`.
- [ ] T410 [US2] Label of the permission and sentence of `STAFF_GROUP_MEMBER_INVALID` in `AUP/i18n/en.json` and `pl.json`.

**Verification**: T408 (contract). Run `check:port-shape`, `check:action-route-permissions`, the permission inventory test.

**Checkpoint — review of the backend block** (`code-reviewer`, `security-engineer`, `database-engineer`).

### Phase 2.3 — Screen

- [ ] T411 [US2] Failing `AT/modules/admin_users/StaffGroupsPage.test.tsx`: the list shows names in the reader's language and
  switches between active and archived; empty, no-results and error are in words; without the permission the menu row is
  absent, with it present.
- [ ] T412 [US2] Implement `AU/admin/pages/StaffGroupsPage.tsx`, route and menu row in `AU/admin/index.ts`.
- [ ] T413 [US2] Failing `AT/modules/admin_users/StaffGroupEditPage.test.tsx`: a missing English name is said at its field and
  nothing is sent; only added and removed people are sent; a deactivated person is marked in words; *Delete* asks first; the
  unsaved-changes prompt appears.
- [ ] T414 [US2] Implement `AU/admin/pages/StaffGroupEditPage.tsx`.
- [ ] T415 [P] [US2] Remaining texts in both languages; palette coverage passes.

**Verification**: T411, T413 (screens); `palette-coverage.test.ts`.

**Checkpoint — review of the UI block** (`designer`, `code-reviewer`).

### Phase 2.4 — Finish

- [ ] T416 [US2] Failing case in `BT/integration/tasks/off-state.test.ts`: with Tasks off a group can be created, changed and
  deleted.
- [ ] T417 [P] [US2] Demo: one or two groups in `AU/backend/demo/` (`rows.ts`, `seed.ts`, `reset.ts`), a case in `demo.test.ts` that
  reset removes them.
- [ ] T418 [P] [US2] `AUP/docs/admin_users.md` and its Polish page: groups, what they do not do, the port; pin.
- [ ] T419 [P] [US2] Changesets (contracts, admin_users, minor); `UP/`: a new permission nobody holds until it is given.
- [ ] T420 [US2] Run `check:module-docs`, `check:docs-translations`, `check:bundle-pairing`, `check:release-intent`.
- [ ] T421 [US2] Run the named integration and contract tests locally; result in the pull request.
- [ ] T422 [US2] Walk `quickstart.md` § PR 2.

**Verification**: T416, T417, T421, T422.

---

## PR 3a — Offers: rules and API (US3) — **waits for Q3**

### Phase 3a.1 — Contract and schema

- [ ] T500 [P] [US3] Failing cases in `CON/tasks.test.ts`: a create body with an offer and assignees, or an offer and `private`, is
  refused; `seenOfferId` alone, or beside anything but a change of assignees, is refused; a summary parses with and without `offer`; the three filters parse.
- [ ] T501 [US3] Extend `CON/tasks.ts` per `contracts/admin-api.md` §3 and the doc comments of `TaskCommandPort.create`,
  `setAssignees`, `setStatus`; build the packages.
- [ ] T502 [US3] Failing cases in `BT/integration/tasks/migration.test.ts`: a second open offer of one task is refused by the
  database, one after an ended offer is accepted; an end without a reason is refused; deleting a task deletes its offers.
- [ ] T503 [US3] Migration `--module tasks --name offers`; entities `TaskOffer`, `TaskOfferAnswer` (`@RuleScoped`) per
  `data-model.md` §3; `composer:generate`; commit the registry.

**Verification**: T500 (contract parsing), T502 (database constraints).

### Phase 3a.2 — Who may answer, and what is live

- [ ] T504 [US3] Failing `TK/backend/services/offer-eligibility.test.ts`: a table of people (inactive, without *View tasks*, outside
  the project, eligible, the delegator) gives the right numbers and set; a draft is judged as if published; a person who
  declined is not left to accept; the delegator alone does not keep an offer alive.
- [ ] T505 [US3] Implement `TK/backend/services/offer-eligibility.ts` on `staffGroupReadPort`, `permissionService` and
  `createTaskAudience`.
- [ ] T506 [US3] Failing `BT/integration/tasks/offers-live.test.ts`: an offer stops being shown the moment a row is written to
  `task_assignees` **by plain SQL**, as another module's writer would; also when the status closes and when the group is deleted;
  a control offer stays.
- [ ] T507 [US3] Implement `TK/backend/services/task-offer-visibility.ts` (`liveOfferSql`, `endOpenOffer`); add the readers to
  `TASK_ACCESS_READERS`.
- [ ] T508 [US3] Extend the existing seam guard, failing case first, in `TK/backend/task-visibility-seam.test.ts`: a source file that writes `task_assignees` and does not
  call `endOpenOffer` is reported by name; a fixture of such a file proves the detector.

**Verification**: T504 (unit), T506 (integration), T508 (static).

### Phase 3a.3 — Offer, accept, decline, withdraw

- [ ] T509 [US3] Failing `BT/integration/tasks/offers.test.ts`, offering: refused for an assigned, a closed and a private task, an
  archived or deleted group, and nobody eligible but the delegator, each with its `reason` and nothing written; offering again
  ends the old offer and earlier declines no longer count; a stale or missing `replacesOfferId` is refused while the
  offer is live; after the group was deleted the task can be offered to another at once, without it, and the dead offer has
  ended with its reason; creating a task with an offer
  that is refused creates no task.
- [ ] T510 [US3] Answering: after accept the caller is the only assignee; a second accept by the same person is a success with one
  history entry; a decline changes neither the status nor the others' view and can be followed by an accept; a person who left
  the group is refused; one who no longer sees the task gets what a missing task gives; an answer to an older offer never touches
  the newer one; a person who joined later finds it.
- [ ] T511 [US3] Implement `TK/backend/commands/task-offer-commands.ts` and `TK/backend/services/offer-service.ts`; lock the task
  first; extend `createTaskCommand`.
- [ ] T512 [US3] Failing `BT/integration/tasks/offers-race.test.ts` on separate connections: 20 members accept at once and exactly
  one is assigned, repeated 5 times (100 in T533); accept against withdraw, against assign with `seenOfferId`, and against close
  with `seenOfferId`: one takes effect, the other gets `TASK_OFFER_ENDED` with the reason; **without**
  the field an assignment and a closing after an accept change the task as today; the taker's name is there for a
  reader who sees the task.
- [ ] T513 [US3] Implement `endOpenOffer` and `seenOfferId` in `changeTaskAssigneesCommand` and in the status Command.
- [ ] T514 [US3] Failing cases in `offers.test.ts`, endings: closing ends the offer and reopening leaves the task unassigned and not
  offered; removing a status whose replacement closes ends the offers of the moved tasks; making an offered task private is
  refused until it is withdrawn; moving it into a project keeps the offer for those who see the project; `taskCommandPort`
  assigning somebody ends it.
- [ ] T514a [US3] Failing cases in `offers.test.ts`, no half-written request: a `PATCH` with a new title and `private: true` on an
  offered task is `409`, and the title, the audit log and the offer are as before; a `PATCH` with `seenOfferId`, assignees and a
  title is `400` and nothing is written; the assignees alone with an ended `seenOfferId` are `409` and unchanged; a control
  `PATCH` of the same title alone is saved. Making a task private whose offer is dead (its group was deleted) succeeds
  and closes that offer.
- [ ] T515 [US3] Implement in `#checkPrivacy` of `task-service.ts` (before the first Command), `changeTaskPrivacyCommand`, `task-reassignment.ts` and `workflow-config-service.ts`.
- [ ] T516 [US3] Failing cases, drafts: an offer of a draft is in nobody's offered part; publishing makes it so; publishing is
  refused when nobody is eligible any more and the task stays a draft; publishing a draft whose offer is already dead
  (its group was deleted) succeeds and closes that offer.
- [ ] T517 [US3] Implement in `publishTaskCommand` and `task-service.ts`.

**Verification**: T509, T510, T514, T514a, T516 (integration), T512 (integration, real concurrency).

### Phase 3a.4 — Routes, reads, history

- [ ] T518 [US3] Failing `BT/contract/tasks/offers.contract.test.ts`: a holder of *View tasks* only accepts and declines, and is
  refused offer, withdraw, assign and status; a holder of *Create and edit tasks* without *Offer tasks to staff groups* is
  refused an offer (also inside create) and may withdraw; a body naming another person in accept changes nothing.
- [ ] T518a [US3] Failing cases in `offers.contract.test.ts`, no oracle: a holder of both offer rights outside a project gets for
  `offer-reach`, offer and withdraw on its task exactly the answer a missing task gets (`404 TASK_NOT_FOUND`), and for
  `offer-reach` and create with that project exactly the answer of a missing project (`422 TASK_CONTEXT_INVALID`); the same
  for somebody else's draft; a control caller who sees the project gets the numbers.
- [ ] T519 [US3] Implement `TK/backend/routes/routes.offers.ts` and the check in the create route; permission `tasks:offer` and error
  codes in `TK/manifest.ts`; label and sentences in `TKP/i18n/en.json`, `pl.json`.
- [ ] T520 [US3] Failing cases in `offers.test.ts`, reads: `GET /tasks/offered` holds only live offers to the caller's groups that
  the caller sees and has not declined, with a total; `inGroups` is true for a member with nothing offered and false for
  somebody in no group or only in a deleted one; the summary and detail name the group in the reader's language; after an
  acceptance the detail names the delegator; the three filters; `assignee=none` includes offered tasks; `offer-reach` answers
  numbers and no names; the staff-group lookup needs *View tasks* only and offers no archived group.
- [ ] T521 [US3] Implement the reads in `offer-service.ts` and `task-service.ts` (`#filters`, `#summaries`, `#detail`), one
  statement per page.
- [ ] T522 [US3] Failing `BT/integration/tasks/offers-visibility.test.ts`: one offered task in a project, one draft, seen by a member
  without access and by a control member, on the list, board, calendar if merged, counts, search, pickers, offered part and
  history: absent for the first and present for the second.
- [ ] T523 [US3] Failing cases in `TK/backend/services/task-history-service.test.ts` and `task-audit-sentinels.test.ts`: each ending has
  one entry with who and when, a deleted group is still named, no title is in an audit state. Implement in
  `task-history-service.ts` and `task-audit-state.ts`.

**Verification**: T518, T518a (contract), T520, T522 (integration), T523 (unit).

### Phase 3a.5 — Declined by everyone, deleting a group

- [ ] T524 [US3] Failing `BT/integration/tasks/offers-sweep.test.ts`: the last decline marks the offer at once; the last person
  deactivated, or taken out of the project, marks it at the next pass; a person who joins later clears it; two passes at the
  same time take different offers; at most 200 a tick, the oldest first; a draft's live offer is never marked;
  an offer, a draft's too, whose group is deleted, whose task got an assignee by SQL or was closed by SQL, is ended with its
  reason and a history entry; with no open offer the pass opens no scope.
- [ ] T525 [US3] Implement `TK/backend/services/offer-sweep-service.ts` and the pass in `TK/backend/workers/tasks-reminders-worker.ts` with its
  probe in `scheduled-work-probe.ts`.
- [ ] T526 [US3] Failing cases in `BT/integration/admin_users/staff-groups.test.ts`: a group named by a live offer, a draft's too, is
  not deleted and the refusal names no task; after withdrawal it is; with Tasks off it is, and after switching on the task is
  unassigned and not offered; a participant that fails refuses the deletion.
- [ ] T527 [US3] Policy point in `CON/staff-groups.ts`, `AU/manifest.ts` and `staff-group-commands.ts`; participant in
  `TK/backend/index.ts` and `TK/manifest.ts`; conformance with `expectPolicyParticipantConformance`; `STAFF_GROUP_IN_USE` and the
  sentence that suggests *Archive* in `AUP/i18n` and `StaffGroupEditPage.tsx`.

**Verification**: T524, T526 (integration).

**Checkpoint — review of the backend block** (`code-reviewer`, `security-engineer`, `database-engineer`).

### Phase 3a.6 — Finish

- [ ] T528 [US3] Extend `off-state.test.ts`: with Tasks off the offer routes are absent and the worker does nothing; on again an
  open offer is as it was and eligibility is worked out afresh.
- [ ] T529 [US3] Failing cases in `BT/integration/tasks/digest.test.ts` and `reminders.test.ts`: an offered task due today is in no
  member's digest, and in the taker's after acceptance; a reminder to the assignees reaches no member; the setter's own reminder
  still comes.
- [ ] T530 [US3] `BT/perf/tasks/offers.perf.test.ts`: the offered part and the offered filter with 2 000 open offers among 20 000
  tasks; the plan uses the partial indexes.
- [ ] T531 [P] [US3] `TKP/docs/tasks.md` for engineers, both languages, pin; changesets (contracts, tasks, admin_users); `UP/`: the
  new permission, codes and optional fields.
- [ ] T532 [US3] Run `check:module-boundary`, `check:port-catches`, `check:error-translations`, `check:release-intent`, `check:docs-translations`.
- [ ] T533 [US3] Run the named tests locally; run T512 once with 100 rounds (SC-002); run the existing tasks integration tests
  with no staff group present (SC-009); result in the pull request.
- [ ] T534 [US3] Walk `quickstart.md` § PR 3a.

**Verification**: T528, T529 (integration), T530 (performance), T533, T534.

---

## PR 3b — Offers on the screens, bell, status on acceptance (US3) — **waits for Q3**

### Phase 3b.1 — Bell and setting

- [ ] T600 [US3] Failing cases in `TK/backend/services/task-notifier.test.ts`: who is told of an offer (eligible, not the delegator),
  of an acceptance (the delegator; nobody when they accepted or no longer see the task); somebody who joins later is not told; the text has the number and no title.
- [ ] T601 [US3] Implement the kinds in `task-notifier.ts`; call them after commit from `offer-service.ts` and on publication.
- [ ] T602 [US3] Failing cases in `offers-sweep.test.ts`: the notice that everybody declined is written once with a decline and a
  sweep running together and never again after the flag is cleared and set; the creator is told when the delegator is inactive;
  nobody when neither may see the task; with the bell off nothing is written, now or after switching it on; when writing the
  bell entry fails, the claim is not taken.
- [ ] T603 [US3] Implement the claim with `recordWithin` in `offer-sweep-service.ts`; decline runs it as its own Command after it
  has committed, so a failed notice undoes no decline (a case in T602 proves it).
- [ ] T604 [US3] Failing cases in `offers.test.ts`, status on acceptance: empty changes nothing; an allowed open status is set by the
  same request with its own history entry; a move the workflow does not allow, a status that is gone and one that now closes all
  leave the status and the acceptance succeeds; a status change, and a removed move of the workflow, that commit while the
  accept waits for the task's lock do not fail the acceptance; a member with *View tasks* only gets the move too.
- [ ] T605 [US3] Setting `tasks.accept_status` in `TK/manifest.ts`; split the in-Command part of `TaskTransitionService.apply`
  into *may it move* and *move*; the accept Command asks the first after the lock and skips on no; nothing is caught.
- [ ] T606 [US3] Failing cases in `BT/contract/tasks/tasks.contract.test.ts`: the settings answer says why a stored status has no
  effect; storing a closing one is refused; `tasks:configure` is needed; a change writes one audit entry
  with the actor and the old and new code, and a refused one writes none. Implement in `task-settings-service.ts`, `routes.settings.ts`.

**Verification**: T600 (unit), T602, T604 (integration), T606 (contract).

**Checkpoint — review of the backend block** (`code-reviewer`, `security-engineer`).

### Phase 3b.2 — Offering

- [ ] T607 [US3] Failing `AT/modules/tasks/offer-to-group.test.tsx`: the choice is absent without `tasks:offer` and present with it;
  the form says "2 of 5"; with 0 it cannot be sent and says why; choosing a group clears chosen people; a refusal by `reason`
  is a translated sentence at the field.
- [ ] T608 [US3] Implement `TK/admin/components/offers/OfferToGroup.tsx` and `StaffGroupPicker.tsx`; use them in `TaskCreate.tsx`.
- [ ] T609 [US3] Failing `AT/modules/tasks/task-offer-panel.test.tsx`: offered, the screen shows the group, the delegator and the buttons
  each right allows; after a decline the member can still accept; after an acceptance the delegator is named; a lost race shows
  who took it and the fresh task; assigning, *Assign to me* and closing send `seenOfferId`, and the assignees
  travel alone. In `AT/modules/tasks/TaskBoard.test.tsx`: moving an offered card, by drag and by menu, sends `seenOfferId`; a
  task without an offer sends none; on `TASK_OFFER_ENDED` the card goes back, the taker is named and the board loads again.
- [ ] T610 [US3] Implement `TK/admin/components/offers/TaskOfferPanel.tsx`; use it in `TaskDetail.tsx`, `TaskFacts.tsx`, `AssigneePicker.tsx`;
  `seenOfferId` in `TK/admin/api.ts`, `TaskDetail.tsx`, `TaskFacts.tsx` and `TaskBoard.tsx`.
- [ ] T611 [US3] Failing case in a new file, `AT/modules/tasks/TaskDetail.history.test.tsx`: each kind of offer entry is a sentence naming the person and the
  group. Implement the sentences.
- [ ] T612 [US3] Failing case for *Status on acceptance* in `AT/modules/tasks/TaskGeneralSettingsPage.test.tsx`: only open statuses are
  offered; a stored one without effect is explained. Implement in `TaskGeneralSettingsPage.tsx`.

**Verification**: T607, T609, T611, T612 (screens).

### Phase 3b.3 — *Offered to my groups*

- [ ] T613 [US3] Failing cases in `AT/modules/tasks/MyTasksPage.test.tsx`: the part has its count and stands above list and board;
  *Accept* moves the task to one's own list without a reload of the page; *Decline* removes it; a lost race says who took it;
  focus goes to the next row, then to the heading; the filters of the screen apply; it is absent when the server
  answers `inGroups: false`, and says that nothing is offered when it answers true with no tasks.
- [ ] T614 [US3] Implement `TK/admin/components/offers/OfferedToMyGroups.tsx`; use it in `MyTasksPage.tsx`; read functions in `api.ts`.
- [ ] T615 [P] [US3] Remaining texts in both languages, with Polish plural forms.
- [ ] T616 [P] [US3] Demo: an open offer to a demo group in `packages/demo-composition/src/tasks.ts`; a case in `tasks.test.ts` that it is
  live and that reset removes it.
- [ ] T617 [US3] If PR 4b is merged: a failing case that the part stands above the calendar too, then the code. If not, T219 does it.

**Verification**: T613, T617 (screens), T616 (unit).

**Checkpoint — review of the UI block** (`designer`, `code-reviewer`).

### Phase 3b.4 — Finish

- [ ] T618 [US3] Extend `off-state.test.ts`: with the bell off, offer, accept and decline work.
- [ ] T619 [P] [US3] `TKP/docs/tasks.md` for users: offering, answering, what the group sees, the setting; both languages; pin.
- [ ] T620 [P] [US3] Changeset (tasks, contracts, minor); `UP/`: how to give the right, and that people who do the work need *Create
  and edit tasks*.
- [ ] T621 [US3] Run `check:bundle-pairing`, `check:module-docs`, `check:docs-translations`, `check:release-intent`.
- [ ] T622 [US3] Run the named integration and contract tests locally; result in the pull request.
- [ ] T623 [US3] Walk `quickstart.md` § PR 3b.
- [ ] T624 [US3] Time the offer of an existing task from its screen: under 30 seconds (SC-001).

**Verification**: T618 (off-state), T622, T623, T624.

---

## PR 3c — Marks and filters (US3) — **waits for Q3**

### Phase 3c.1 — Marks and filters

- [ ] T700 [US3] Failing `AT/modules/tasks/offered-marks.test.tsx`: list, board card and `TasksPanel` show the group in place of
  *Unassigned* and *Declined by everyone* in words; a task with neither offer nor assignee still says *Unassigned*.
- [ ] T701 [US3] Implement in `TK/admin/components/task-columns.tsx`, `TaskCard.tsx`, `TaskMarkers.tsx`, `TK/admin/zones/TasksPanel.tsx`.
- [ ] T702 [US3] Failing case in `AT/modules/projects/ProjectDetail.tasks-tab.test.tsx`: the project's *Tasks* tab names the group.
  Implement in `packages/modules/projects/src/admin/pages/project-detail/tabs/TasksTab.tsx`.
- [ ] T703 [US3] Failing cases in `TK/admin/lib/task-filters.hidden.test.ts` and a new `task-filters.offers.test.ts`: the three filters go
  to the address and into a saved view and back; a group that no longer exists is dropped and counted; the badge of *More
  filters* counts them.
- [ ] T704 [US3] Implement in `task-filters.ts`, `TaskFilters.tsx`, `use-task-views.tsx`, `use-task-vocabulary.ts`.
- [ ] T705 [US3] Failing case in `BT/contract/tasks/board.contract.test.ts`: the board's columns and counts obey the three filters.
  Implement if it fails.
- [ ] T706 [US3] Failing case in `BT/integration/tasks/saved-views.test.ts`: a view saved before this feature opens unchanged. To see it fail, run
  it once against a reader that refuses unknown or missing keys.
- [ ] T707 [P] [US3] Texts in both languages.
**Verification**: T700, T702 (screens), T703 (unit), T705 (contract), T706 (integration).

**Checkpoint — review** (`designer`, `code-reviewer`).

### Phase 3c.2 — Finish

- [ ] T708 [P] [US3] Docs in both languages, pin; changesets (tasks, projects).
- [ ] T709 [US3] Run the lints, `check:bundle-pairing`, `check:docs-translations`, `check:release-intent`.
- [ ] T710 [US3] Run the named tests locally; result in the pull request.
- [ ] T711 [US3] Walk `quickstart.md` § PR 3c.

**Verification**: T710, T711.

---

## PR 5b — The group's week (US5) — **waits for Q3**

### Phase 5b.1 — Server

- [ ] T800 [US5] Failing cases in `CON/tasks.test.ts` and `CON/admin-preferences.test.ts`: `staffGroupId` with people parses, with
  `assignee` it is refused; a choice stored by 5a without a group still reads. Implement; build the packages.
- [ ] T801 [US5] Failing cases in `BT/integration/tasks/calendar.test.ts`: a group and a person who is in it give one row; a group
  of 63 answers 50 and says 63; a deactivated member has no row; an archived or deleted group is dropped and said so.
- [ ] T802 [US5] Offered: live offers to the group due in the range are in `offered`, those of another group, hidden from the reader
  or accepted are not; items and offered together stop at 500.
- [ ] T803 [US5] Implement both in `TK/backend/services/calendar-service.ts`.

**Verification**: T801, T802 (integration).

**Checkpoint — review of the backend block** (`code-reviewer`, `security-engineer`).

### Phase 5b.2 — Screen and finish

- [ ] T804 [US5] Failing cases in `AT/modules/tasks/task-calendar-people.test.tsx`: the last row is *Offered, not accepted*; it is absent
  with people only; "Showing 50 of 63 people"; a dropped group is announced; the month shows offered tasks with the group's name.
- [ ] T805 [US5] Implement in `TaskPeopleWeek.tsx`, `TaskDayList.tsx`, `TaskCalendar.tsx`.
- [ ] T806 [US5] Failing cases: the group is remembered with the people; `group` in the address wins and saves nothing.
- [ ] T807 [US5] Implement in `CalendarPeoplePicker.tsx`, `task-view-address.ts`, `TaskCalendarView.tsx`.
- [ ] T808 [P] [US5] Texts in both languages.
- [ ] T809 [P] [US5] Docs in both languages, pin; changesets (contracts, tasks).
- [ ] T810 [US5] Extend `calendar.perf.test.ts` with a group of 20 and its offers.
- [ ] T811 [US5] Run the lints and the docs, text and release checks.
- [ ] T812 [US5] Run the named tests locally; result in the pull request.
- [ ] T813 [US5] Walk `quickstart.md` § PR 5b; find who has the fewest tasks without leaving the screen (SC-008).

**Verification**: T804, T806 (screens), T810 (performance), T812, T813.

**Checkpoint — review of the UI block** (`designer`, `code-reviewer`).

---

## PR 6 — Dependent fields (US6) — **blocked on Q1**

Read `specs/conventions/custom-field-writes.md` and design the details (research R15) before the first task.

### Phase 6.1 — Rule and enforcement

- [ ] T900 [US6] Failing cases in `CON/custom-fields.test.ts`: a rule without values is refused; a definition without a rule parses as
  today. Implement `showWhen` and `offersShowWhen` in `CON/custom-fields.ts`.
- [ ] T901 [US6] Migration `--module custom_fields --name show_when`; the entity's column; `composer:generate`.
- [ ] T902 [US6] Failing `packages/modules/custom_fields/src/backend/services/definition-show-when.test.ts`: refused when the
  controlling field is not a single choice, is of another record type or has a rule itself, and when the field is one customers
  fill in; an option a rule names, and a field that controls another, cannot be deleted.
- [ ] T903 [US6] Implement in `custom-field-definition.service.ts`.
- [ ] T904 [US6] Failing cases in `value-validation.test.ts`: shown, required and empty is refused and names the field; not shown is
  never required; the value of a field that stops being shown is kept and returns; a value and its type sent together are
  judged by the new type.
- [ ] T905 [US6] Implement in `custom-field-value.service.ts` (`validateAndMerge`) and its projections.
- [ ] T906 [US6] Failing cases in `BT/integration/tasks/custom-fields-host.test.ts`: through the screen's route and through
  `taskCommandPort` the rule holds; a hidden value is on neither the task nor its card and matches no filter, and a control task
  of the right type does.
- [ ] T907 [US6] Implement in `custom-field-list-filter.service.ts`, `TK/backend/services/task-custom-fields.ts`, `board-card-field-service.ts`.

**Verification**: T902, T904 (unit), T906 (integration).

### Phase 6.2 — Screens and finish

- [ ] T908 [US6] Failing `AT/admin-kit/custom-field-values-show-when.test.tsx`: the field comes and goes with the type and keeps what
  was typed; a refusal is said at the field.
- [ ] T909 [US6] Implement in `KIT/components/custom-field-values/` and in the definition editor of `packages/modules/custom_fields/src/admin/`.
- [ ] T910 [P] [US6] Texts, docs of custom fields and tasks in both languages, pin; changesets; `UP/`.
- [ ] T911 [US6] Run `check:custom-field-writes` and the text, docs and release checks.
- [ ] T912 [US6] Run the named tests locally; result in the pull request.
- [ ] T913 [US6] Walk `quickstart.md` § PR 6.

**Verification**: T908 (component), T912, T913.

**Checkpoint — review** (`code-reviewer`, `security-engineer`, `designer`).

---

## Coverage

### Requirements → tasks

| Requirement | Tasks |
| --- | --- |
| FR-001 | T001–T004, T007, T008 |
| FR-002 | T005–T008 |
| FR-003 | T007, T009 |
| FR-004 | T009, T015, T016 |
| FR-005 | T011, T012, T015, T017, T018 |
| FR-006 | T009, T010, T019, T020 |
| FR-007 | T013, T014 |
| FR-008 | T400–T404 |
| FR-009 | T416 |
| FR-010 | T407 |
| FR-011 | T408, T409 (own permission); T520, T306, T801 (names on other screens) |
| FR-012 | T409, T411, T412, T415 |
| FR-013 | T405, T509, T520 |
| FR-014 | T526, T527, T523 (history) |
| FR-015 | T403, T405 |
| FR-016 | T509, T511, T518, T607, T608 |
| FR-017 | T504, T505, T510, T518a, T522 |
| FR-018 | T504, T509, T518a, T520, T607 |
| FR-019 | T600, T601 |
| FR-020 | T510–T513, T600, T609 |
| FR-021 | T510 |
| FR-022 | T518 |
| FR-023 | T518, T519 |
| FR-024 | T520, T609, T613, T614, T617 or T219 |
| FR-025 | T506–T508, T512–T515, T514a, T609, T610 |
| FR-026 | T509, T518, T524 |
| FR-027 | T524, T525, T602, T603 |
| FR-028 | T520, T609, T610, T700–T702 |
| FR-029 | T604–T606, T612 |
| FR-030 | T529 |
| FR-031 | T520, T521, T703–T705 |
| FR-032 | T523, T611 |
| FR-033 | T201, T208, T209, T216, T217 |
| FR-034 | T103–T106, T210, T213, T216 |
| FR-035 | T205, T213 |
| FR-036 | T103, T205, T212 |
| FR-037 | T210, T212, T213 |
| FR-038 | T203, T204, T206, T210, T218 |
| FR-039 | T206, T217 |
| FR-040 | T212 |
| FR-041 | T103, T212, T214, T215, T226 |
| FR-042 | T200, T206, T212 |
| FR-043 | T304–T307, T311, T801 |
| FR-044 | T304, T308, T309 |
| FR-045 | T802–T805 |
| FR-046 | T300, T310, T311 |
| FR-047 | T302, T303, T304, T310, T806, T807 |
| FR-048 | T206, T304, T308 |
| FR-049 | configuration, no code; the docs of T224 say how; existing custom-field filter tests cover it |
| FR-050 | configuration, no code; existing workflow tests cover it |
| FR-051 | T900–T903, T908, T909 |
| FR-052 | T904–T906 |
| FR-053 | T904, T906, T907 |
| FR-054 | T009, T206, T304, T518a, T522, T529, T802 |
| FR-055 | T021, T223, T315, T416, T528, T618 |
| FR-056 | T007, T013, T403, T523; settings: T606 |
| FR-057 | T022, T220, T224, T314, T418, T531, T619, T708, T809, T910 |
| FR-058 | T003, T223, T300, T706; no group exists because T402 only creates tables |
| FR-059 | T212, T213 |
| FR-060 | T005, T007, T019 |

### Success criteria → tasks

| Criterion | Tasks |
| --- | --- |
| SC-001 | T520, T613, T624 |
| SC-002 | T512, T533 |
| SC-003 | T009, T206, T304, T522, T802 |
| SC-004 | T524, T602 |
| SC-005 | T205 |
| SC-006 | T222, T313, T810 |
| SC-007 | T028 |
| SC-008 | T813 |
| SC-009 | T533 |

### Edge cases → tasks

| Edge case | Tasks |
| --- | --- |
| A member loses eligibility between seeing and accepting | T510 |
| Acceptance meets a withdrawal, an assignment or a closing | T512, T609 |
| The same person accepts twice | T510 |
| The delegator is a member too | T504, T600 |
| Exhausted without a decline; a later joiner reopens it | T524 |
| The delegator cannot see the task or is deactivated | T602 |
| An offered task is closed, then reopened | T514 |
| An offered task moves into a project | T514 |
| An offered task is made private | T514, T514a |
| A draft is offered | T516, T524 |
| The status on acceptance is removed or closes tasks | T604, T606, T612 |
| Tasks is switched off; a group is deleted meanwhile | T526, T528 |
| The bell is switched off | T602, T618 |
| An Organization is merged while Tasks is off | T013 |
| A merged-away Organization | T005, T007 |
| A personal Organization | T005, T019 |
| A task due near midnight, read in another zone | T205, T212 |
| The clocks change during the week or month shown | T100, T205 |

Acceptance scenarios with no line above: US1-7 → T013; US2-4 → T403, T405, T408; US3-10 → T510, T600; US4-2 → T205; US4-8 → T105,
T216; US5-2 → T304, T308; US5-6 → T310.
