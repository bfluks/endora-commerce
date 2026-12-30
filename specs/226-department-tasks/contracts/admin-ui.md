# Contract: admin screens

Every text is a key in the module's own `i18n/en.json` and `pl.json`. Every screen has a loading, an empty, an error
and, where filtered, a no-results state, in words. Controls are 44 px high on touch. Nothing is told by colour alone.
Validation is written next to the field, never the browser's bubble. A refusal shows a translated sentence chosen by code
and `reason`.

## 1. Organization link — PR 1 (`tasks`)

| Place | Change |
| --- | --- |
| Zone `organization.detail.tabs` | new tab, id `tasks.linked`, *Tasks*; count = open tasks; needs `tasks:read`; draws `TasksPanel` with `kind="organization"` in the tab layout |
| `/tasks/new?link=organization:<id>` | the Organization is filled in |
| `/tasks/new?link=order\|quote_request\|opportunity:<id>` | the record **and** its Organization are filled in; each has *Remove* |
| Task screen, *Linked records* | Organization is a kind in the picker; a personal one is marked *Private customer* |
| Task filters | *Linked record* offers Organization |

The tab id carries the module's prefix, as spec 197 asks of new tabs. If the prefill lookup fails, the form still opens
and works without the Organization.

## 2. Staff groups — PR 2 (`admin_users`)

| Item | Value |
| --- | --- |
| Routes | `/staff-groups` (list), `/staff-groups/new`, `/staff-groups/:id`; all `staff_groups:manage` |
| Menu | section *Access*, after *Administrators*, weight 150 |
| Palette | `open-staff-groups`, `create-staff-group` |
| Permission label | `adminRoles.permission.staff_groups:manage`: *Manage staff groups* / *Zarządzanie grupami pracowników* |

- List: name, members, state; filter *Active / Archived / All*; search.
- Editor: name per language, description, people with a search field. A deactivated person stays listed, marked *Inactive*.
- One sentence on the screen says that a group grants no permission and shows nobody anything new.
- Actions: *Archive* or *Restore*; *Delete* with a confirmation. A refused deletion says that the group has an open offer
  and suggests *Archive* (text ships in PR 3a).

## 3. Offers — PR 3b (`tasks`)

**Create form and task screen.** *Assignees* gains a choice: *People* or *Offer to a group*. The second is shown to
holders of `tasks:offer` only. After a group is chosen, a status line says "2 of 5 people will get this task". With 0 the
button is disabled and the line says why.

**Task screen, offered.** In place of the assignees: *Offered to Support*, who offered it and when, and *Declined by
everyone* when so. Buttons by right: *Accept*, *Decline* (members); *Withdraw*, *Offer to another group*, *Assign a person*
(editors). After an acceptance the facts keep "Handed over by …".

**After Decline** the member sees "You declined this task. You can still accept it while it is offered."

**A lost race** shows, for example, "Anna Nowak has already accepted this task." and reloads the task. No error page.

**What the screen was showing.** While a task shows an offer, assigning somebody, *Assign to me*, a status change on the
task's screen and a move on the board (drag or menu) send `seenOfferId`. On `TASK_OFFER_ENDED` the board puts the card back,
says who took the task and loads again. An assignment is sent alone, without other fields.

**My tasks.** Above the list, the board and the calendar: a section *Offered to my groups* with a count, one row per task:
number, title, group, due date, *Accept*, *Decline*. It is absent when the answer says
`inGroups: false`; in a group with nothing offered it says so in one line. It
obeys the filters of the screen. After an answer, focus goes to the next row or to the section's heading, and a status
line says what happened.

**Settings › General.** *Status on acceptance*: *Do not change* or one open status. When the stored status is gone or now
closes tasks, the screen says that the setting has no effect.

## 4. Marks and filters — PR 3c (`tasks`)

- List, board card, `TasksPanel`, and the project's *Tasks* tab: *Offered to Support* where *Unassigned* stood; a mark
  *Declined by everyone*.
- Filters under *More filters*: *Offered* (yes, no), *Offered to* (group), *Declined by everyone*. They are in the
  address and in saved views. A group that no longer exists is dropped from a view, which says so.

## 5. Shared calendar parts — PR 4a (`packages/admin-kit`)

`src/components/calendar/`: `date-math.ts`, `day-labels.ts`, `CalendarFrame.tsx`, `CalendarMonthTable.tsx`,
`SegmentedRadio.tsx`; `src/lib/use-narrow-screen.ts`. Exported from `./components` and `./lib`. Texts of the frame are
in the `core` bundle; CRM's keys for them are removed.

| Part | Props that matter |
| --- | --- |
| `CalendarFrame` | `views`, `view`, `date`, `today`, `onNavigate`, `state`, `onRetry`, `notice`, `toolbarExtra`, `timeZoneNote`, `titleHeading`, `children` |
| `CalendarMonthTable` | `date`, `today`, `caption`, `entriesOf(day)`, `renderEntry`, `limit` (3), `onMore(day)` |

CRM's calendar looks and behaves exactly as before.

## 6. Calendar — PR 4b (`tasks`)

| Part | File in `packages/modules/tasks/src/admin/components/calendar/` |
| --- | --- |
| Fetches and draws; props only | `TaskCalendar.tsx` |
| Week: a table of seven days, no hours | `TaskWeek.tsx` |
| List of days when the calendar's own width is too small for its grid | `TaskDayList.tsx` |
| One task: number, title, status, time, marks, link | `TaskCalendarEntry.tsx` |
| Owns the address and what is remembered | `TaskCalendarView.tsx` |

```ts
interface TaskCalendarProps {
  view: 'week' | 'month';
  date: DayKey | null;                 // null: asks by `view`; the server picks its today
  filters: URLSearchParams;            // API filters
  people?: readonly string[];          // PR 5a
  staffGroupId?: string | null;        // PR 5b
  onNavigate(view: 'week' | 'month', date: DayKey): void;
  taskHref(taskId: string, anchor: DayKey): string;   // carries the way back to the range on screen
  countHref(kind: 'undated' | 'overdueBefore', personId?: string): string;
}
```

- **Address**: `view=week|month`, `date=2026-01-28`; `view=list|board` is understood too (research R10). *Back* from a
  task returns to the same week — the one on screen, which is the server's today's when the address named no day.
  Each move to another range is a new history entry; a move to the range already shown (*Today* on today's week) is
  none.
- The month shows six weeks, three tasks a day, then *+2 more*, which opens that day's week.
- The two counts are links. A zero is text, not a link.
- A line names the zone: "Days and times are in the Europe/Warsaw time zone."
- When cut at 500 (ordered by day), the last entry's day may have more and every later day is not known. From that
  day on no day says *No tasks* and none shows an exact *+N more*, in the week, the month and the list of days: the
  day of the cut says its tasks are not all shown, each later day that they are not shown. The status names the day:
  "Only the first 500 tasks are shown. From this day on, not all tasks are shown: Wednesday, January 28. Narrow the
  filters." A day before the cut without tasks still says *No tasks*.
- **Width**: the grid is drawn while the calendar's own width allows it — 896 px for the week, 640 px for the month —
  measured on its container, not the window, before the first paint, and back to the grid only 32 px past the line.
  Below it, the list of days; the month's lists only that month's days. A task number never breaks.
- **Focus**: after *+N more*, *Retry* and *Back to today* focus is on the range title.
- A month entry cuts its title to a line; the whole title is its link's name, its tooltip, and shown while it has the
  keyboard's focus.
- Nothing can be dragged and there is no date control on an entry (FR-040).
- The view switch shows *List*, *Board*, *Calendar* on *Tasks* and *My tasks*, and as before elsewhere.

## 7. People and groups — PR 5a, 5b (`tasks`)

- On the calendar of *Tasks* only: a picker *People* (5a) and *Group* (5b). While somebody is chosen, the assignee filter
  is replaced by a line "Showing chosen people; the assignee filter is not used", with *Clear*.
- **Week**: a table, one row per person with a row header, seven day columns, and the two counts in the row header.
  A person with no tasks has an empty row that says *No tasks*. The last row is *Offered, not accepted* (5b).
- **Month**: the ordinary month; each entry also shows its assignees' names.
- **Under 640 px**: one section per person, each a list of days.
- Always the same sentence: "Tasks you may not see are not shown here."
- More than 50: "Showing 50 of 63 people." Dropped: "2 chosen people are no longer available."
- **Address**: `person=<id>` (repeated), `group=<id>`. An address with either wins and changes nothing that is remembered.

## 8. Dependent fields — PR 6 (`custom_fields`, admin-kit)

The definition editor gains *Show only for*: a field and its values. The value form of admin-kit hides and shows fields as
the controlling choice changes, keeps what was typed until the form is closed, and announces nothing by itself.
