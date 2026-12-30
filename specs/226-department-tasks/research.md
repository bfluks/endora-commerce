# Research: Tasks offered to a staff group, a task calendar, and tasks of an Organization

**Input**: `spec.md`. Facts were read on `origin/master` at `e6bb4b5ffd`. Each entry is a decision, its reason, and
what was rejected.

## Facts the design rests on

| Fact | Where |
| --- | --- |
| Every read of a task goes through one visibility rule. A test parses the sources and fails on a read outside it. | `packages/modules/tasks/src/backend/services/task-visibility.ts`, `task-access.ts` (`TASK_ACCESS_READERS`), `packages/modules/tasks/src/backend/task-visibility-seam.test.ts` |
| The Command that changes assignees locks the task row first. A privacy change re-checks under the same lock. | `task-commands.ts` (`changeTaskAssigneesCommand`, `changeTaskPrivacyCommand`) |
| The kinds of linked record are also a database check: `task_record_links_record_kind_check`. | `packages/modules/tasks/src/migrations/20261028T140002_tasks_task_management.ts:215` |
| `organizationDetailsPort` checks no reach. The caller does. CRM uses `orgConstraintFor()` and `orgInScope()`. | `packages/modules/crm/src/backend/services/crm-lookup-service.ts` |
| `tasks` binds `orders`, and `orders` binds `organizations`. So `tasks` may bind `organizations` without a cycle. | `packages/modules/orders/src/manifest.ts:171` |
| A due date's day is stored in `tasks.due_on`, already counted in the Tasks time zone. The filters use this column. | `task-service.ts` (`#filters`, `#overdueSql`) |
| The bell can be written inside the caller's transaction. | `AdminNotificationRecordPort.recordWithin` |
| `DELETE /tasks/:id` is gated by `tasks:read`; the service decides the rest. | `packages/modules/tasks/src/backend/routes/routes.tasks.ts:226` |

---

## R1 — Staff groups live in `admin_users`

**Decision.** `admin_users` owns two tables, the screen, the permission `staff_groups:manage` and a read port,
`staffGroupReadPort`. Other modules see groups only through the port.

**Why.**

- A group is a set of administrators. The module that owns administrators also owns when one is deactivated or
  deleted, so FR-015 is one join in one place.
- `tasks` already depends on `admin_users`. No new edge appears.
- FR-009 holds by itself: `admin_users` cannot be switched off.
- If the answer to Q3 is "a role is the group" or "one department field", only the inside of the port changes.
- Visibility by group is a likely later need. A rule about who sees what must not hang on a module with a switch.

**Constitution XVII.** This grows a module that is locked on. That needs a reason, and it is this: a group without
administrators has no meaning, and a group that could vanish would silently end offers and, later, hide or show
records. An operator who does not want groups gives nobody the permission: the menu row, the palette entry and the
screen are then absent, and no group exists.

**Rejected.**

- *A new module with a switch.* It adds a second off-state to every offer and calendar path, and a switch that
  would be dangerous once visibility depends on groups.
- *A new module locked on.* Principle XVII keeps that set minimal. This one would have no reason of its own.
- *Inside `tasks`.* FR-009 forbids it.
- *A role as a group.* An administrator has one role; FR-008 allows many groups; a role grants permissions (FR-010).

**Consequence.** Groups have no off-state, so nothing in offers or the calendar has to handle one.

**Later, additive.** A lead is a nullable column on the membership. Nesting is a nullable `parent_id` and a new port
method. Visibility by group is a new reader of the port. None is built now.

## R2 — Names, archive and delete

**Decision.** The name is a map per admin language, by the rule tasks use for statuses (`TaskLocalizedNameSchema`:
English required, others fall back to it). Archiving sets `archived_at`. Deleting sets `deleted_at` and removes the
memberships; the row stays, so history can still name the group (FR-014).

**Rejected.** *A real delete with the name copied into every history entry*: the copy is in one language and goes
stale. *Refusing to delete ever*: the spec asks for deletion.

## R3 — Refusing to delete a group in use

**Decision.** A policy point owned by `admin_users`, `admin_users.staffGroupDelete` (commutative, any "in use"
wins, fails closed). `tasks` contributes one participant that answers whether a live offer names the group. A
participant of a switched-off module is skipped by the platform, which is what FR-014 asks for. The point ships
with its first participant (PR 3a), not before.

**Rejected.** *`admin_users` asks `tasks`*: a dependency cycle. *A registry of its own*: spec 188 already gives this.
*A foreign key from offers*: it would also refuse while Tasks is off, and the refusal would be a database error.

**Race.** An offer made while its group is being deleted may survive the check. Such an offer is not live (R4) and
the sweep ends it with the reason `group_deleted`.

## R4 — The offer, and when it is live

**Decision.** Two tables, `task_offers` and `task_offer_answers` (`data-model.md` §3). A partial unique index allows
one row per task with `ended_at is null`.

An offer is **live** when all of these hold:

1. `ended_at` is null;
2. the task has no row in `task_assignees`;
3. the task's status is open;
4. the group is not deleted.

Every read uses this one definition, a function that renders SQL in one file. So assigning somebody ends the offer
for every reader at once, whichever code wrote the assignee. That includes writers that do not exist yet, such as
bulk reassignment (spec 228), which changes rows of `task_assignees`.

The known writers also **close the row**, in the same transaction, through one helper `endOpenOffer(em, taskId,
reason, actor)`: change of assignees, change of status to a closing one, removal of a status whose replacement is
closing, withdrawal, a new offer, making a task private. The sweep (R6) closes what a foreign writer left behind, with a history entry. A
static test lists the files that write `task_assignees` and fails on a new one that does not call the helper.

**An offer that is open but no longer live is "dead".** Nobody is shown it, so nobody can be asked to replace it.

- The offer Command, under the task lock, closes a dead one itself with the reason that holds (`group_deleted`, `closed`,
  `assigned`) and then goes on. `replacesOfferId` is asked for a **live** offer only. For a task that may be offered at all,
  the usual case is a deleted group; an assigned or closed task is refused for its own reason first.
- Making a task private is refused by a live offer only, and closes a dead one.
- Accept, decline and withdraw of a dead offer answer `409 TASK_OFFER_ENDED` with that reason.

**The gap this leaves.** If a foreign writer assigns somebody and the assignment is removed before the sweep runs,
the offer would look live again. The sweep runs every few minutes, the known writers close at once, and the static
test keeps new writers honest.

**Rejected.**

- *A database trigger.* It hides a rule from the Commands and the audit log.
- *Columns on `tasks`.* Declines need rows, and earlier offers must stay readable in history.
- *An assignee of the kind "group".* Every reader of `task_assignees` would have to learn it: digest, reminders,
  board, spec 228.

## R5 — One winner

**Decision.** Every Command that offers, answers or ends an offer locks the task row first (`lockedTask`,
`for update`), then reads the offer again. That is the order today's assignee Command uses, so the two also
exclude each other.

| Situation | Answer |
| --- | --- |
| Accept, offer live, caller an eligible member | the caller becomes the only assignee; `200` |
| The same person accepts again and is still assigned | `200`, nothing written, nothing audited |
| Accept or decline after the offer ended | `409 TASK_OFFER_ENDED` with a reason; the taker's name when the reader may see the task |
| Accept or decline a task the caller may not see | `404 TASK_NOT_FOUND`, as for a missing task |
| Caller is not, or no longer, a member | `403 TASK_OFFER_NOT_MEMBER` |
| Withdraw loses to an accept | `409 TASK_OFFER_ENDED`, naming the taker |
| Assign or close loses to an accept, request carries `seenOfferId` | the same `409` |
| The same, request without `seenOfferId` | an ordinary change of an assigned task, as today |

The routes name the offer (`/tasks/:id/offers/:offerId/accept`). A stale screen can therefore never answer a newer
offer to another group.

**How assign and close know.** Their requests may carry `seenOfferId`, the open offer the screen was showing. When it is
present and that offer has ended meanwhile, the write is refused under the lock. Our screens always send it while an
offer is shown. Without it (another module, an older client) assigning and closing work as today: they end the offer if
it is open, and change the task if it is not. So nobody's integration is refused for a field it does not know. The spec
says the same. Our screens that assign or change a status are `TaskDetail.tsx`, `TaskFacts.tsx` and `TaskBoard.tsx`.

**A refused `PATCH` writes nothing.** `updateTask` runs one Command per kind of change, the assignees near the end and
*make private* last. A `409` there would leave the title or the due date already saved. So:

- `seenOfferId` is accepted only in a request that changes the assignees **and nothing else**; otherwise `400
  VALIDATION_FAILED` before anything is read. Such a request is one Command. Our screens already save the assignees alone
  (`TaskFacts.tsx`, *Assign to me* in `TaskDetail.tsx`).
- The refusal to make an offered task private is checked in `#checkPrivacy`, before the first Command, beside today's
  checks for assignees and context. The privacy Command checks again under the lock.
- What remains: an offer made between that check and the last Command of a `PATCH` that changes several things. The
  assignee rule of private tasks has the same window today. Our screen sends *Private* alone, so it cannot meet it.

*Rejected*: one transaction for the whole `PATCH`. It would change seven Commands, their audit entries and
`taskCommandPort`, for one refusal. *Moving the assignees first*: a changed context decides who may be assigned.

**Rejected.** *A conditional `update … where ended_at is null` without the lock*: it settles two accepts, but not
accept against assign, which writes another table. *A Redis lock*: a second truth beside the row.

## R6 — Declined by everyone

**Decision.** `task_offers.exhausted_at` stores the state. It is worked out again at three moments:

- after an offer is made and after each decline, in the same request;
- in a new pass, *offers*, of the existing `tasks-reminders` worker.

The pass covers causes that send no request: a deactivated person, a lost permission, lost access to a project, a
person who joins later (the flag is cleared).

- The worker ticks every 60 seconds. The pass takes at most 200 **open** offers, drafts included and live or not, whose `checked_at`
  is older than 10 minutes, oldest first, `for update skip locked`, and stamps `checked_at`. That is 12 000 offers an hour, and
  the cost of a tick does not grow with the number of open offers.
- A dead offer (R4) is closed with its reason and a history entry. A live offer of a published task is judged for
  exhaustion. A live offer of a draft is only stamped.
- Members, permissions and project access are read once per pass and kept in memory for that pass only.
- **Once.** The Command that sets the flag also claims `exhausted_notified_at` and writes the bell entry with
  `recordWithin`, in one transaction, under the task lock. Two workers, or a worker and a decline, cannot both write.
  A flag that is cleared and set again tells nobody a second time (FR-027: once per offer).
- After a decline this runs as its own Command, once the decline has committed. A notice that fails never undoes a decline;
  the sweep catches up.
- Eligibility is worked out before the lock is taken. Under the lock the members and declines are read again; if they
  changed, nothing is written and the next tick tries again.
- Recipient: the delegator; if they are inactive or may not see the task, the creator; if they may not either, nobody.

**Rejected.** *Working it out in every list read*: up to 50 people and a project check per task on a page.
*Events for deactivation and project membership*: several modules, several events, and one missed event is a silent
failure. *A second queue*: the existing tick already has the probe, the system scope and the claims.

**Accepted.** The filter and the mark *Declined by everyone* can lag by some minutes when nobody declined. The spec
allows an hour.

## R7 — Accepting with *View tasks* only

**Decision.** Two routes of their own, accept and decline, gated by `requireAdmin('tasks:read')`. They take no person
and no field: the actor is the caller. The accept Command writes three things and no other: the caller's assignee row,
the end of the offer, and the configured status move. Everything else keeps its gate.

| Action | Needs |
| --- | --- |
| Offer, offer again | `tasks:write` and `tasks:offer` |
| Withdraw, assign directly | `tasks:write` |
| Accept, decline | `tasks:read`, member of the group, task visible |

**Status on acceptance.** The setting `tasks.accept_status`, empty by default. Its value is read before the Command. Whether
the move is possible is decided **inside** the accept Command, after the task is locked: the target status is read with the
lock `apply` takes today, then the workflow. A status that is gone, closing, the current one, or not reachable means no move,
and the acceptance goes on. Deciding earlier would leave a gap in which another request changes the status and the move is
refused, which would undo the acceptance (FR-029).

The in-Command part of `TaskTransitionService.apply` is split in two: a function that **answers** whether a move is allowed,
and one that makes it. `apply` turns a "no" into today's errors; accept turns it into "no move". Nothing is thrown and
nothing is caught. The move runs as a child Command, so its history entry is the usual one.

**Rejected.** *Letting accept go through `PATCH /tasks/:id`*: it needs `tasks:write`, and a special case in a general
route is how a right widens by accident. *Catching a refused move*: a caught error inside a transaction hides others.

**A number can be an oracle.** `offer-reach` answers how many people may see a task or a project. So it first asks whether
the **caller** may see it, and answers as for a missing one if not: `404 TASK_NOT_FOUND` for a task (`TaskAccess.loadVisible`),
`422 TASK_CONTEXT_INVALID` for a context. The second is what `GET /tasks/lookups/assignees` answers today, the same for a
missing and a hidden project (`#assertSeesContext` in `task-service.ts`); a `404` here would be a second convention for one
question. The other new routes were checked for the same gap; the table is in `contracts/admin-api.md` §3.

## R8 — A calendar shared with CRM, in part

**Decision.** Move to `packages/admin-kit/src/components/calendar/` only what does not know what an entry is:

- the date functions on day keys (`2026-01-31`): week, month, range, shift, title;
- the labels of days and weekdays;
- the frame: toolbar, *Previous*, *Next*, *Today*, *Go to date*, the switch of views, loading, empty and error states,
  the link that skips the calendar;
- the month table, which draws an entry through a function it is given;
- `SegmentedRadio` and `useNarrowScreen`.

CRM keeps its hour grid, its entries, its event form and its address, and imports the rest. `tasks` draws its own week
(no hours), person rows, list of days and entry.

The frame takes `today` as a prop. CRM passes the browser's day, as now. Tasks passes the server's day (R9).

**Why.** FR-041 repeats CRM's accessibility rules. They are about 500 lines that are easy to get wrong twice. The spec
wants the two to look and behave alike.

**Rejected.** *Building separately*: two month tables that drift. *Moving all of CRM's calendar*: its week is hours and
durations, which tasks do not have. *`tasks` importing CRM*: a module may not import another module's screen, and CRM
has a switch.

**The spec allows it**: its assumption says that the behaviour of CRM's calendar does not change, although its code may move.
CRM's own tests stay as they are and must pass.

## R9 — One calendar read, in the Tasks time zone

**Decision.** `GET /api/v1/admin/tasks/calendar` (`contracts/admin-api.md` §4). The server answers `today`, the zone's
name, and for each task its `dueOn` day and its time as text in the Tasks zone. The browser does no time-zone
arithmetic.

- The day is the column `tasks.due_on`, which the due filters use. So SC-005 holds by construction.
- The conditions are the list's own (`#where`), so visibility, filters and custom fields cannot differ.
- At most 45 days and 500 tasks; the read takes 501 rows to know whether there are more.
- The number of statements is fixed: tasks, facts of the page (as the list does), two counts, people. None is per
  task or per person.
- With neither a status nor a category in the query, the server answers open tasks only (FR-039).

**The two counts.** *No due date* and *overdue from before* use the same conditions plus "open". Each opens the list
with filters the list has; the exact queries are in `contracts/admin-api.md` §4. Both name `statusCategory=open`, because
the list without a status shows closed tasks too.

**The first read.** The browser cannot know today in the Tasks zone before it has asked. So a read may leave out the range
and name only the view; the server answers its own week or month and says which days it took.

**Rejected.** *Building the calendar from `GET /tasks`*: it is paged, has no counts per person, and no zone.
*Letting the browser place tasks*: a task due at 23:30 would move to another day for a reader in another zone.

## R10 — The third view, the address and what is remembered

**Decision.**

- `calendar` joins `ADMIN_LIST_VIEW_MODES`. `ViewModeToggle` takes the offered modes and shows list and board unless
  told otherwise, so CRM and other callers do not change.
- The address may hold `view` (`list`, `board`, `week`, `month`) and `date`. With `view` in the address, it wins and
  the remembered choice is not touched. Without it, the remembered choice applies; a remembered calendar opens as a week.
- Pressing the switch changes both. A count opens `view=list…`, so looking at it does not change what is remembered.

**Contract note.** `AdminListViewMode` and `TaskLinkKind` are closed sets that carry no `@extensible` marker. We
expect neither to count as a read position of the contract surface: `TaskLinkKind` appears in `taskCommandPort` only as an
input. `check:release-intent` decides (T026, T225); if it refuses, the change needs a ruled break. In any case an overlay with a full `switch` or `Record` over either stops compiling. Both changes get a line in the changeset and the
upgrade notes. Marking them `@extensible` is a separate change and does not help this release.

**Rejected.** *A route of its own for the calendar*: filters and saved views would be lost between views.
*Two remembered modes, week and month*: the spec asks to remember the view, and a second level is not needed.

## R11 — One component for two screens (FR-059)

**Decision.** `TaskCalendar` gets everything as props: people, group, view, date, filters, and callbacks for moving and
for the link of a task. It reads no address and no preference. The page around it, `TaskCalendarView`, owns both. The
endpoint applies the same visibility rule whoever draws the answer.

How another module's screen reaches it is not built: no dashboard zone exists for it yet. When one does, `tasks`
contributes a zone component that wraps `TaskCalendar`, as `TasksPanel` is wrapped today. A test renders the component
with no router address of *Tasks*, which proves the requirement.

**Rejected.** *Putting the component in admin-kit*: the kit would know what a task is.

## R12 — People and groups on the calendar

**Decision.** `person` (repeated) and `staffGroupId` in the calendar's query. They replace `assignee` there and only
there. The server resolves the group, joins the two without doubles, sorts by name and takes 50; it says how many
there were. People who may not be chosen any more are left out and counted in `dropped`.

- The names come from a lookup gated by `tasks:read`: every active holder of *View tasks*.
- The choice is a new preference, `calendarPeople`, a map per list id like `listViewModes`. It is written only when
  the reader changes the choice on the screen. Opening a link writes nothing.
- The fixed sentence about tasks that are not shown is always there. The answer carries no hint whether any exist.

**Split.** Rows for chosen people do not need groups. They are PR 5a. The group choice and the row *Offered, not
accepted* are PR 5b.

**Rejected.** *Keeping the choice in saved views*: a view is shared by list and board, where people do not apply.

## R13 — Link to an Organization

**Decision.** `organization` is the fourth `TaskLinkKind`.

- **Read right**: `customers:read` or `customers:manage`, the pair the Organization's own screen asks for.
- **Reach**: `orgConstraintFor()` and `orgInScope()`, as in CRM's lookup. For a sales representative the platform
  builds this from the same rule as `canSeeOrganization`, which guards the Organization's screen. So a name is shown
  exactly when its screen opens.
- **Resolved in `record-link-service.ts`**, not in `reference-service.ts`. That service resolves what a text may
  mention, and naming an Organization inside a text is out of scope.
- **Not linkable**: a deleted or a merged-away Organization. An existing link to one reads *Unavailable record*.
- **Personal Organizations** are offered and marked with `personal: true`.
- **Prefill**: the lookup of one order, quote request or opportunity also answers its Organization, when the caller
  may read it. The form adds it as a second link that can be removed. The server never adds a link by itself.
- **Merge**: a declared participation, polymorphic on `recordKind = 'organization'`, disposition `union` (insert the
  survivor's link unless it exists, delete the loser's). Links are inserted with SQL, which the ORM freeze does not see,
  so the participation is `freeze: 'guarded'` and the insert calls `assertMergeWritable` first.

**Rejected.** *A column `tasks.organization_id`*: a task may concern two Organizations, and links already have their
rules. *Listing tasks of an Organization's orders in its tab*: FR-006 forbids it.

## R14 — Cost at scale

**Decision.**

- No column is added to `tasks`. Nothing is rewritten.
- One index is added to `tasks`: `(due_on) where due_on is not null`. Today's `(status, due_on)` does not serve a
  range of days across statuses.
- Indexes on the new tables cover the offered part, the filters and the sweep (`data-model.md` §3).
- No indexed column is cast. Parameters are: `t."due_on" >= ?::date`.
- `task_record_links` gets a new check. It is added `not valid` and then validated, so writes are not blocked while
  old rows are read.
- Two performance cases: the calendar at 20 people and 300 tasks among 20 000, and the offered part.

**Paid cost.** Building the index blocks writes to `tasks` for as long as it reads the table: well under a second at
20 000 rows, some seconds at a million. The upgrade notes say so.

**Rejected.** *An index that includes the status or the assignee*: the assignee is another table, and "open" is not a
value of the status column.

## R15 — Dependent custom fields (US6, blocked on Q1)

**Decision, in short.** A definition gets an optional rule: `showWhen: { fieldKey, values }`. The existing `required`
then means "required while shown". So no second flag exists.

- `CustomFieldValueService.validateAndMerge` applies it, so every admin and port write obeys it (FR-052).
- A value of a hidden field is kept in the row. Reads for the screen, the card and the list filter leave it out.
- The controlling field is a single choice of the same record type and has no rule itself. An option a rule names
  cannot be deleted; the refusal names the field.
- Which record types offer the rule is a flag in the entity-type information: `task` only at first.
- A field that customers fill in cannot have a rule.

**Rejected.** *Fields per type stored in Tasks*: FR-051 asks for a general rule of custom fields. *A rule engine with
several conditions*: nobody asked.

Detail is worked out when Q1 is answered. Its tasks are the last phase.

## R16 — No new dependency, no new event

No runtime or development dependency is added. No domain event is added: `assignees_changed.v1` and
`status_changed.v1` already say what an accept did, and nothing subscribes to an offer. No method is added to
`taskCommandPort`: no module offers tasks today.
