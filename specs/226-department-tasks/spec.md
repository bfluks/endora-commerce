# Feature Specification: Tasks offered to a staff group, a task calendar, and tasks of an Organization

**Feature Branch**: `feat/226-department-tasks`
**Created**: 2026-12-29
**Status**: Planned; consistency check clean 2026-12-30 — clarified in part 2026-12-30 (§ *Clarifications*); open: Q1; Q3 is planned on its default by the owner's decision
**Issue**: endora-commerce#3909
**Input**: Task: Endora Hub TM-194. A person hands a task to a colleague or to a whole department.
Everybody in the department gets it, anyone may decline for themselves, and whoever accepts does it.
Also asked for: a type on a task, with fields that depend on the type; a week calendar of one's own
tasks and of a group's, to see the workload before delegating; and tasks attached to a customer
Organization, listed on its screen.

**Amends** `specs/165-task-management/spec.md` (that file is not edited):

| Statement of 165 | What changes |
| --- | --- |
| FR-001: a task has zero or more assignees | A task without assignees can also be **offered** to one staff group (User Story 3). |
| FR-018, User Story 3: a list and a board | A **calendar**, by week or by month, is the third view, on *Tasks* and on *My tasks* (User Story 4). |
| User Story 3 scenario 6: *My tasks* holds the tasks one is assigned to | It also has a separate part for tasks offered to one's groups (FR-024). |
| FR-020: the filters | More: an Organization, no due date, offered, the group offered to, declined by everyone (FR-006, FR-031, FR-038). |
| FR-031, FR-032: links to opportunities, orders and quote requests | An Organization is the fourth kind of linked record (User Story 1). |
| FR-041: *Create and edit tasks* is needed to change a task | Accepting and declining for oneself needs *View tasks* only (FR-023). Offering to a group needs one more permission (FR-016). |
| Out of scope: calendar views | A week and a month calendar are in scope. Timeline views stay out. |
| Out of scope: automations | One is added: an optional status on acceptance (FR-029). No general rules engine. |

It also amends `specs/192-organization-merge/spec.md`: task links join the records that follow a
merged Organization (FR-007). `specs/163-projects-and-tasks/spec.md` stays as it is: a project still
decides who sees its tasks.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Staff group** | A named set of administrators, for example a department. Not a role: it grants no permission and shows nobody anything new. In the code base "department" already means a level of the storefront menu, so that word is not used. |
| **Member** | An active administrator who is in a staff group now. |
| **Offer** | A task without assignees handed to one staff group, waiting for one member to accept. |
| **Eligible member** | A member who could be assigned the task today: active, holds *View tasks*, and may see the task. |
| **Delegator** | The person who made the current offer. |
| **Exhausted offer** | An open offer that no eligible member other than the delegator is left to accept: they declined or are no longer eligible. Shown as *Declined by everyone*. |
| **Tasks time zone** | The time zone set for the Tasks module (165). |

## What the platform does today *(measured on `master`, 8dbd3374ed)*

- **Assignees.** Up to 20 people. An assignee must be active, hold *View tasks* and, for a task in a
  project, see that project. There is no staff group, team or department anywhere. An administrator has
  exactly one role, and a role is a set of permissions.
- **Who sees a task.** Every holder of *View tasks*, except: a task in a project follows the project, a
  draft is its creator's, a private task is its creator's and *See private tasks* holders'. Links to
  records change nothing here.
- **What *View tasks* alone allows.** Reading, commenting, one's own digest and saved views. Changing a
  status, the assignees or any field needs *Create and edit tasks*. So a person can be assigned a task
  whose status they cannot change.
- ***My tasks*** shows one's own open, published tasks, at most 500. It does not offer the filters it
  implies: assignee, open or closed, drafts. Its status filter offers open statuses only.
- **The person filter** on *Tasks* picks one person, and offers only creators and assignees of tasks the
  reader may see. Somebody with no tasks cannot be found there.
- **The board** has a column per status and shares the filters with the list. No filter finds tasks
  without a due date. The choice of list or board is remembered per person and per screen.
- **Time.** "Overdue" and the due-date filters count days in the Tasks time zone. A due *time* is
  written on the list in the browser's time zone.
- **Linked records.** An opportunity, an order or a quote request, up to 20 per task. The Organization
  screen accepts tabs from other modules; Tasks adds none.
- **Reading an Organization** needs *View customers* or *Manage customer organizations*, and the
  Organization must be within the reader's reach.
- **Bell entries** name a task by its number, never its title.
- **CRM's calendar** (`specs/143-crm-sales-opportunities/`, User Story 22) shows opportunity events only.
- **Custom fields.** A single-choice field can already be a list filter and appear on a board card. A
  field cannot depend on another field's value. Custom-field filters need *custom fields: read*.

## User Scenarios & Testing *(mandatory)*

Each story is one shippable slice.

### User Story 1 — Tasks of an Organization (Priority: P1)

A user attaches a task to a customer Organization. The Organization's screen lists its tasks with
their status, and each side leads to the other.

**Why this priority**: work about a customer is lost when it cannot be found from the customer.

**Independent Test**: from an Organization add a task; find it on the *Tasks* tab with its status;
open it and return to the Organization by its link.

**Acceptance Scenarios**:

1. **Given** a task and an Organization the user may read, **When** they link the two, **Then** the task
   names the Organization with a link, and the Organization's *Tasks* tab lists the task with its status,
   assignees and due date.
2. **Given** an Organization with three open tasks and one closed, all visible to the reader, **When** its
   screen opens, **Then** the tab shows the count 3 and lists all four.
3. **Given** the *Tasks* tab, **When** a user who may create tasks chooses *Add task*, **Then** the new
   task's form already holds the Organization.
4. **Given** *Add task* on an order, a quote request or an opportunity, **When** the form opens, **Then** it also holds
   that record's Organization, which the user can remove before saving.
5. **Given** a reader who may see the task but not the Organization, **When** they open the task, **Then**
   the link reads *Unavailable record*, with no name.
6. **Given** a task on the Organization that the reader may not see, **Then** it is neither listed nor counted.
7. **Given** a task linked to both Organizations of a merge, **When** the merge ends, **Then** it has
   one link, to the surviving Organization.

---

### User Story 2 — Staff groups (Priority: P1)

An administrator keeps the list of departments and who is in each.

**Why this priority**: the offer and the group calendar both need it. On its own it gives one agreed
list of who belongs where.

**Independent Test**: create a group, add three people, one of whom is in another group; rename it in
both languages; archive it; find the screen from the command palette.

**Acceptance Scenarios**:

1. **Given** a holder of *Manage staff groups*, **When** they create the group *Support* with a name per
   admin language and three members, **Then** it is listed with three members.
2. **Given** an administrator in one group, **When** they are added to a second, **Then** they are in both.
3. **Given** a person added to a group, **Then** their permissions and the records they see are unchanged.
4. **Given** a group, **When** it is archived, **Then** it can no longer be chosen for a new offer, and
   offers already open go on. It can be restored.
5. **Given** an open offer to a group, **When** somebody tries to delete the group, **Then** it is refused
   with the reason and *Archive* is suggested (once User Story 3 is delivered).
6. **Given** a member whose account is deactivated, **Then** they no longer count as a member, and
   count again when reactivated.
7. **Given** a user without *Manage staff groups*, **Then** the screen, its menu entry and its palette
   entry are absent for them, and a direct request is refused.

---

### User Story 3 — Offer a task to a group; one person accepts (Priority: P1)

A user offers a task to a group instead of naming a person. Every member who may see the task finds it
under *Offered to my groups*. The first to accept becomes the assignee.

**Why this priority**: this is the core of the request.

**Independent Test**: offer a task to a group of three; decline as the first, accept as the second, try
to accept as the third; read who did what in the task's history.

**Acceptance Scenarios**:

1. **Given** a task without assignees, **When** it is offered to *Support*, **Then** every eligible member
   is told once in the bell and finds it under *Offered to my groups* in *My tasks*.
2. **Given** an offered task, **When** one member accepts, **Then** they are its assignee, it moves to
   their own tasks and leaves everybody else's offered part. The delegator is told in the bell.
3. **Given** two members who accept at the same moment, **Then** exactly one becomes the assignee; the
   other is told who took it.
4. **Given** an offered task, **When** a member declines, **Then** it leaves only their offered part and
   stays with the others, its status does not change, and they can still open it.
5. **Given** a member who declined, **When** they accept while the offer is open, **Then** the task is theirs.
6. **Given** every eligible member has declined, **Then** the task stays open and unassigned, reads
   *Declined by everyone*, and the delegator is told once.
7. **Given** an offered task, **When** somebody assigns a person directly, **Then** the offer ends.
8. **Given** a declined task, **When** it is offered again, **Then** earlier declines no longer count and
   the members are told again.
9. **Given** a task in a project that two of five members may see, **When** it is being offered, **Then**
   the form says that 2 of 5 will get it, without naming the others; **given** none of them may see it,
   **Then** the offer is refused.
10. **Given** a person who joins the group while an offer is open, **Then** they find the task in their
    offered part; a person who leaves the group no longer does.
11. **Given** a member who holds *View tasks* only, **Then** they can accept and decline.
12. **Given** a user who may edit a task but does not hold *Offer tasks to staff groups*, **Then** the offer is
    absent from the forms and a direct request is refused; they can still assign a person or withdraw an offer.
13. **Given** the setting *Status on acceptance* names a status, **When** a task is accepted, **Then** it
    moves there if the workflow allows it; otherwise the acceptance still succeeds and the status stays.

---

### User Story 4 — My week and month (Priority: P2)

A user switches *My tasks* or *Tasks* to a calendar and sees the week or the month, each task on its due day.

**Why this priority**: a list sorted by due date does not show how work falls across the week.

**Independent Test**: with tasks due on two days of this week, one overdue and one without a due date,
open the calendar; find the two on their days and the others in the two counts.

**Acceptance Scenarios**:

1. **Given** a task due this week, **When** its assignee opens the calendar on *My tasks*, **Then** it is on
   its due day with its number, title and status, and opens with one click.
2. **Given** a day with a task due at 14:00, one at 9:00 and one without a time, **Then** the order is:
   without a time, 9:00, 14:00.
3. **Given** the week, **When** the user chooses *Previous*, *Next*, *Today* or a date, **Then** that week is
   shown and the address leads back to it.
4. **Given** tasks without a due date and tasks overdue from before the week or month shown, **Then** two counts
   say how many, and each opens the list of exactly those tasks.
5. **Given** filters or a saved view on the list, **When** the user switches to the calendar, **Then** they
   still apply; the choice of view is remembered.
6. **Given** *Tasks*, **When** the calendar opens, **Then** it shows open tasks, and closed ones once the
   filter asks for them. *My tasks* shows open tasks only, as in its other views.
7. **Given** a window narrower than 640 px, **Then** the calendar is a list of days and nothing scrolls sideways.
8. **Given** the month and a day with five tasks, **Then** the day shows three and *+2 more*, which opens that
   day's week.

---

### User Story 5 — The group's week, before delegating (Priority: P2)

A user chooses a group or several people and sees one row per person for the week.

**Why this priority**: it tells the delegator who has room. It needs User Stories 2 and 4.

**Independent Test**: choose a group in which one person has tasks and one has none; find a row for each;
sign in on another device and find the same choice.

**Acceptance Scenarios**:

1. **Given** the calendar on *Tasks*, **When** a group is chosen, **Then** there is a row for each member,
   with the tasks assigned to them on their due days, including members with no tasks.
2. **Given** a task with two assignees who are both shown, **Then** it is in both rows.
3. **Given** open offers to the chosen group due that week, **Then** a separate row *Offered, not accepted*
   shows them (once User Story 3 is delivered).
4. **Given** a choice of people, **When** the user comes back, also on another device, **Then** it is still made.
5. **Given** tasks the reader may not see, **Then** they are not shown and not counted; a fixed sentence,
   always present, says that such tasks are not shown.
6. **Given** a link to a colleague's calendar view, **When** it is opened, **Then** it shows the week and
   people in the link and does not replace the reader's own remembered choice.

---

### User Story 6 — Fields that depend on the type (Priority: P3)

An operator already can add a *Type* field to tasks. Now a field can be shown, and required, only for
chosen types.

**Why this priority**: the type itself needs no code. This part is built only when somebody names the
fields it is for (Q1).

**Independent Test**: make the field *Address* depend on the type *Visit* and required; save a *Visit*
without it and be refused; save a *Call* and never see it.

**Acceptance Scenarios**:

1. **Given** *Address* is shown only for *Visit*, **When** a user picks another type, **Then** the field is
   not shown and not required.
2. **Given** a required field that is shown and empty, **When** the task is saved from the screen or by an
   integration, **Then** it is refused and the field is named.
3. **Given** a filled *Address*, **When** the type changes away and back, **Then** its value is there again.

### Edge Cases

- **A member loses eligibility between seeing and accepting**, for example by leaving the group or the
  project: the acceptance is refused. If they no longer see the task, the answer is the one for a task
  that does not exist.
- **Acceptance meets a withdrawal, a direct assignment or a closing**: one of them takes effect. An acceptance
  or a withdrawal that comes second is refused and says what happened. So is an assignment or a closing whose
  sender was shown the offer, and every screen of this application MUST say which offer it showed. A request
  that does not say, such as another module's or an older integration's, assigns or closes as it does today
  (FR-058): an offer still open ends, and an already accepted task is changed like any assigned task.
- **The same person accepts twice** (a double click): the second answer is a success and changes nothing.
- **The delegator is a member too**: they may accept, are not told about their own offer, and do not count
  when deciding that everyone declined.
- **An offer is exhausted without a decline**, because the last person left was deactivated or lost
  access: treated as declined by everyone. A member who joins later makes it an ordinary open offer again.
- **The delegator can no longer see the task or is deactivated**: the creator is told instead; if they
  cannot be told either, nobody is, and the filter still finds the task.
- **An offered task is closed**: the offer ends. Reopened, the task is unassigned and not offered.
- **An offered task moves into a project**: the offer stays, for the members who may see the project.
- **An offered task is made private**: refused until the offer is withdrawn.
- **A draft is offered**: nobody is told or shown anything until it is published. Publishing is refused
  if nobody would be eligible.
- **The status on acceptance is removed or becomes a closing status**: the setting has no effect, and
  its screen says so.
- **Tasks is switched off**: tab, calendar and offers disappear and return unchanged. Staff groups stay.
  Eligibility is worked out afresh on return. A group can be deleted meanwhile, because nothing of a module
  that is off may show; an offer to it has then ended and its task is unassigned.
- **The bell is switched off**: offers work; nobody is told, and *My tasks* still shows them.
- **An Organization is merged while Tasks is off**: its links follow when Tasks is back (192 FR-071).
- **A merged-away Organization** cannot be newly linked.
- **A personal Organization** (a private customer): it can be linked like any other, from its own screen, from
  the picker and by prefilling. The picker marks it as a private customer, so it is not taken for a company.
- **A task due near midnight, read in another time zone**: the calendar uses the Tasks time zone for both
  the day and the time, and names it. The list may show another hour, as today.
- **The clocks change during the week or month shown**: each day appears once and each task is on one of them.

## Requirements *(mandatory)*

**[platform]** marks what has to be built; **[configuration]** what an operator sets up today, with no code.

### Functional Requirements

**Organization link (User Story 1)**

- **FR-001** [platform]: A task MUST be linkable to an Organization, within the existing limit of 20 links.
- **FR-002** [platform]: Linking or picking an Organization MUST need the right to read it, and the
  Organization within the user's reach. Changing a task's links still needs *Create and edit tasks*.
- **FR-060** [platform]: Personal Organizations MUST be linkable wherever others are, and MUST be marked as
  private customers in the picker.
- **FR-003** [platform]: A link to an Organization the reader may not read, or that no longer exists, MUST
  read *Unavailable record* and reveal nothing about it. A link MUST NOT change who sees the task.
- **FR-004** [platform]: The Organization's screen MUST have a *Tasks* tab for holders of *View tasks*. It
  lists the linked tasks the reader may see, with number, title, status, assignees and due date, and
  shows the count of open ones.
- **FR-005** [platform]: The tab MUST offer *Add task*, with the Organization filled in, to holders of
  *Create and edit tasks*. A task added from an order, a quote request or an opportunity MUST be prefilled
  with its Organization too, removable, when the user may read it.
- **FR-006** [platform]: The tab MUST list directly linked tasks only: not those of the Organization's
  branches, orders, quote requests or opportunities. The task filters MUST accept an Organization.
- **FR-007** [platform]: When Organizations are merged, links MUST move to the surviving one, without
  doubles, and MUST be counted in the merge preview.

**Staff groups (User Story 2)**

- **FR-008** [platform]: The platform MUST keep staff groups: a name per admin language, an optional
  description, active or archived, and members. An administrator MAY be in any number of groups.
- **FR-009** [platform]: Staff groups MUST NOT belong to Tasks: they stay available and editable while Tasks is off.
- **FR-010** [platform]: Membership MUST NOT grant a permission or make any record visible.
- **FR-011** [platform]: Creating, changing, archiving, restoring and deleting a group MUST need its own
  permission, *Manage staff groups*. Where another screen offers groups or their members to choose from,
  that screen's permission MUST be enough to read their names.
- **FR-012** [platform]: The screen MUST be reachable from the menu and the command palette.
- **FR-013** [platform]: An archived group MUST NOT be offered in any picker. Its open offers MUST go on.
- **FR-014** [platform]: Deleting a group MUST be refused while Tasks is on and an open offer names it,
  without saying which task. History MUST still name a deleted group.
- **FR-015** [platform]: A deactivated or deleted administrator MUST NOT count as a member.

**Offer, accept, decline (User Story 3)**

- **FR-016** [platform]: A user who may edit a task and holds a permission of its own, *Offer tasks to staff
  groups*, MUST be able to offer it to one active staff group, any of them, when
  creating it or later, if it has no assignee, is open and is not private.
- **FR-017** [platform]: Eligibility MUST follow today's rules for an assignee and MUST be judged by the
  current membership whenever the offer is shown or answered. An offer MUST NOT let anybody see a task
  they could not see before.
- **FR-018** [platform]: An offer that no eligible member other than the delegator could accept MUST be
  refused. The form MUST say how many of the group's members will get it, as numbers only.
- **FR-019** [platform]: Offering MUST record the delegator and tell each eligible member except them
  once in the bell, by the task's number and never its title. Somebody who joins later is not told.
- **FR-020** [platform]: Accepting MUST make the member the only assignee and end the offer. Of any
  number of simultaneous acceptances exactly one MUST succeed. A later one MUST be refused, naming who
  took the task to somebody who may still see it. The delegator MUST be told once that the task was
  accepted, unless they accepted it themselves or may no longer see it.
- **FR-021** [platform]: Declining MUST affect only the member who declines: the task leaves their offered
  part and nothing else about it changes. They MUST be able to accept later while the offer is open.
- **FR-022** [platform]: A person MUST be able to accept or decline only for themselves.
- **FR-023** [platform]: Accepting and declining MUST need *View tasks* only. They grant no other right to
  change the task.
- **FR-024** [platform]: *My tasks* MUST show tasks offered to the reader's groups in a separate, counted
  part, in every view, with *Accept* and *Decline*. Tasks they declined are not in it. The task's own
  screen MUST offer the same two actions.
- **FR-025** [platform]: A user who may edit the task MUST be able to withdraw the offer. Assigning somebody,
  by a person or another module, or closing the task MUST end it.
- **FR-026** [platform]: Offering again, to the same or another group, MUST need the permission of FR-016 and
  start afresh: earlier declines
  do not count and eligible members are told.
- **FR-027** [platform]: An exhausted offer MUST leave the task open, unassigned and in its status, and MUST
  read *Declined by everyone*. The delegator MUST be told once per offer, within one hour.
- **FR-028** [platform]: The task, the list and the board card MUST show *Offered to* and the group's name
  in place of *Unassigned*. The task MUST name the delegator, also after acceptance.
- **FR-029** [platform]: A setting, empty by default and changed with *Configure tasks*, MUST let the
  operator choose one open status a task moves to on acceptance, if the workflow allows that move. A
  move that is not allowed MUST NOT stop the acceptance. No status name may be assumed.
- **FR-030** [platform]: An offered task MUST NOT be in anybody's daily digest, and its members get no
  reminders. Reminders their setters made for themselves go on.
- **FR-031** [platform]: On *Tasks*, every view MUST be filterable by *offered*, by the group offered to,
  and by *declined by everyone*. The filter *unassigned* includes offered tasks.
- **FR-032** [platform]: Offering, accepting, declining, withdrawing and an offer's other endings MUST be
  in the task's history, with who and when.

**Week and month calendar (User Story 4)**

- **FR-033** [platform]: *Tasks* and *My tasks* MUST offer a calendar beside the list and the board, with
  the same filters and saved views. The choice MUST be remembered per person and per screen.
- **FR-034** [platform]: The calendar MUST offer a *Week*, seven days from Monday, and a *Month* of whole weeks,
  today marked, with *Previous*, *Next*, *Today* and going to a date. The address MUST hold the view and
  the date. A day of the month MUST show up to three tasks and how many more, which opens that week.
- **FR-035** [platform]: Each task MUST be on its due day, those without a time first, then by time. There
  are no hours to scroll through, because a task has a due moment and no length.
- **FR-036** [platform]: Days and due times on the calendar MUST be in the Tasks time zone, and the screen
  MUST name it. A task's day MUST be the day the due-date filters use.
- **FR-037** [platform]: Each task MUST show its number, title, status and, if any, time; mark overdue,
  draft and private; and be a link to the task that leads back to the same week or month.
- **FR-038** [platform]: The calendar MUST show how many matching open tasks have no due date and how many
  are overdue from before the week or month shown. Each count MUST open the list of exactly those tasks. A filter
  for *no due date*, which does not exist today, MUST be added to both screens.
- **FR-039** [platform]: On *Tasks* the calendar MUST show open tasks unless the status filter asks for
  others. *My tasks* MUST show open, published tasks assigned to the reader.
- **FR-040** [platform]: The calendar MUST be read only: it has no way to change a due date.
- **FR-041** [platform]: The calendar MUST be fully usable with a keyboard and a screen reader, on the
  terms of 143 FR-150. Under 640 px it MUST be a list of days. Loading, empty and error states MUST be
  in words.
- **FR-042** [platform]: One read MUST cover at most 45 days and 500 tasks, and MUST say when there are more.
- **FR-059** [platform]: The calendar MUST be usable on another screen, such as a dashboard, for a given person or
  group: it works from the people, view and date it is given, does not need the address of the *Tasks*
  screen, and follows the same rules on who sees what.

**Group calendar (User Story 5)**

- **FR-043** [platform]: On the calendar of *Tasks* a reader MUST be able to choose people, one staff group,
  or both: at most 50 people, and the screen says when a group has more. It MUST offer every active
  holder of *View tasks* by name, also one with no tasks. With nobody chosen it is the week or month of all
  matching tasks.
- **FR-044** [platform]: With people chosen, the *Week* MUST have one row per person and seven days, each person
  once, with the two counts of FR-038 per row. The *Month* MUST show their tasks together, each with its
  assignees' names.
- **FR-045** [platform]: With a group chosen, a row *Offered, not accepted* MUST show the open offers to it
  by due day.
- **FR-046** [platform]: Chosen people MUST take the place of the assignee filter while they are chosen; the
  screen says so, and every other filter applies. Back on the list, its own assignee filter is unchanged.
- **FR-047** [platform]: The choice MUST be remembered per administrator across devices and be part of the
  address. An address MUST win over the remembered choice without replacing it. A person or group that
  can no longer be chosen MUST be left out, and the screen says so.
- **FR-048** [platform]: The calendar MUST show and count only tasks the reader may see. It MUST always
  state that other tasks are not shown, in the same words whether or not there are any.

**Type and dependent fields (User Story 6)**

- **FR-049** [configuration]: A type on a task MUST need no new code: a single-choice custom field, offered as
  a list filter and on the board card. Filtering by it needs *custom fields: read*, as today.
- **FR-050** [configuration]: An operator's own statuses, any moves between them, priorities and tags MUST
  need no new code. A status meaning that a task is given up as a whole is such a status; it is not
  what a member's *Decline* does.
- **FR-051** [platform]: An operator MUST be able to make a custom field shown, or shown and required, only
  for chosen values of one single-choice field of the same record type. The rule MUST be a general one of
  custom fields, offered on tasks first. A dependent field cannot itself control another.
  [NEEDS CLARIFICATION: Q1 — which types need their own fields, and which fields?]
- **FR-052** [platform]: The rule MUST hold on every write, from the screen or an integration. A field that
  is not shown is never required.
- **FR-053** [platform]: The value of a field that stops being shown MUST be kept and return with it. While
  not shown, it MUST NOT appear on the task or its card, or match a filter.

**Every story**

- **FR-054** [platform]: Offered tasks, group rows and Organization tabs MUST follow today's rules on who
  sees a task on every surface: lists, board, calendar, counts, pickers, search, bell, digest, history,
  *My tasks* and the Organization's screen. Drafts and private tasks included.
- **FR-055** [platform]: While Tasks is off, everything here except staff groups MUST be absent, and MUST
  return unchanged. With the bell off, everything else MUST work.
- **FR-056** [platform]: Every change to groups, members, links, offers and settings MUST be recorded in the
  audit log.
- **FR-057** [platform]: Every text MUST exist in Polish and English, and the documentation pages MUST
  describe the feature for users and engineers in both.
- **FR-058** [platform]: After the upgrade existing tasks, links, saved views and preferences MUST work as
  before. No group exists until somebody creates one.

### Key Entities

- **Staff group**: name per language, description, active or archived.
- **Group membership**: an administrator in a staff group.
- **Offer**: a task, a staff group, the delegator, when, and how it ended. At most one open per task.
- **Answer to an offer**: a member's decline or acceptance, and when.
- **Task link**: now also to an Organization.
- **Calendar choice**: per administrator, the people and the group last chosen.
- **Field rule**: a custom field, the field it depends on, the values it is shown for, and whether it is
  then required.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user offers an existing task to a group in under 30 seconds, and every eligible member finds
  it in *My tasks* within one minute.
- **SC-002**: In 100 trials of 20 members accepting at once, each task ends with exactly one assignee.
- **SC-003**: For every surface of FR-054, a reader who may not see a task finds neither the task nor a count
  that includes it, in 100 % of checks.
- **SC-004**: After every member has declined, the delegator is told within one hour, once.
- **SC-005**: For 100 % of tasks due in a week, the calendar's day equals the day the due-date filter finds.
- **SC-006**: A group's week with 20 people and 300 tasks is readable within 2 seconds of being chosen.
- **SC-007**: From an Organization's screen a user reaches any of its tasks in two clicks, and returns in one.
- **SC-008**: A user finds who in a group has the fewest tasks due this week without opening a task or
  leaving the screen.
- **SC-009**: With no staff group created, every existing task check gives the same result as before.

## Clarifications

### Session 2026-12-30 (owner)

| # | Question | Decision |
| --- | --- | --- |
| Q2 | What happens when everybody declines? | The task stays open and the delegator is told. |
| Q4 | Does acceptance change the status? | Only if the operator sets a status. |
| Q5 | Must one directly assigned person also accept? | No, as today. |
| Q6 | Is a third person needed on a task? | No: creator or delegator, and assignee. |
| Q7 | Who sees an offered task? | Everybody who sees it today. |
| Q8 | How is a group's week laid out? | A row per person. |
| Q9 | Does the calendar hint at hidden tasks? | No: one fixed sentence. |
| Q10 | Is the Organization prefilled from an order, a quote request or an opportunity? | Yes, removable. |
| Q11 | Is a month view needed? | Yes, week and month from the start (FR-034). |
| Q12 | Can the person who accepted give the task back? | No special action; a holder of the permission of FR-016 offers it again. |
| Q13 | Are offered tasks in the daily digest? | No. |
| Q14 | May an assignee with *View tasks* only change the status of their task? | No, as today. Members who will do the work need *Create and edit tasks*. |
| Q15 | Is the delegator told when somebody accepts? | Yes, in the bell. |
| Q16 | Who may offer a task to a group? | Holders of a separate permission who may edit the task, to any active group (FR-016). |
| Q17 | In which time zone does the calendar write a due time? | The Tasks time zone, named on the screen. The list writes the browser's, so the two can differ for somebody in another zone. |
| Q18 | Can a task be attached to a private customer's personal Organization? | Yes, everywhere (FR-060). |
| Q19 | Must the calendar be ready for a dashboard? | Yes, a requirement (FR-059). |
| Q20 | Is one flat list of groups enough for now? | Yes; nothing asked for needs a lead or nesting. |
| Q21 | What belongs to the platform? | Every [platform] requirement here. Dictionaries, statuses, types and the members of groups are an installation's configuration. |

## Open questions

Each has a default, already written into the requirements.

| # | Question | Default applied | Alternative | Waits for |
| --- | --- | --- | --- | --- |
| Q1 | Which types need their own fields, and which fields? | User Story 6 is specified and waits; nothing else depends on it. | Drop it: all fields always shown. | The requester names the fields; blocks User Story 6 only |
| Q3 | What is a staff group? | A new platform record, separate from roles. | A role used as a group (one per person); or one department field on the administrator. | The requester. The owner decided on 2026-12-30 to plan on the default; no code of User Stories 2, 3 and 5 before the answer, except the week with a row per chosen person, which uses no groups (owner, 2026-12-30) |

## Assumptions

- A group has up to about 50 people, and an installation has tens of groups.
- Why somebody declines can be written as a comment; no reason is asked for.
- Anybody who holds *View tasks* may learn who is in a staff group, as they can already find every
  colleague when mentioning one.
- The week starts on Monday in both languages, as in CRM's calendar.
- For planning: a group's lead, nested groups and visibility by group are likely later needs. None is built. The
  plan should not make them a rewrite.
- The behaviour of CRM's calendar does not change, although its code may move to be shared. The two calendars
  should look and behave alike.
- Demonstration data gains one or two groups, an open offer, and tasks with due dates in the current week.

## Out of scope

Absences, although showing them on the group calendar and warning when delegating is a likely next step;
recurring tasks; the dashboard widgets themselves; roles or visibility by group; reassigning many tasks at
once; a group's lead and nested groups; CRM events on the same calendar; offering to several groups at once;
changing dates by dragging; addressing staff announcements to a group; naming an Organization
inside a task's text; dependent fields on forms customers fill in.

## Dependencies

- **Organizations** and **Administrators** — cannot be switched off.
- **Custom fields** — cannot be switched off; User Story 6 extends it.
- **Organization merge** (192), **record tabs** (`specs/197-universal-record-tabs/`), **saved views** — used as they are.
- **Orders**, always present, and **Quote requests** and **CRM**, optional — the prefilled Organization.
- **Bell** — optional.
