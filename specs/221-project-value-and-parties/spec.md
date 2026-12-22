# Feature Specification: Computed project value, Organization roles and close reasons

**Feature Branch**: `feat/221-project-value-and-parties`
**Created**: 2026-12-22
**Status**: Draft — eleven open questions for the owner (§ *Open questions*); not ready for planning
**Input**: An operator that sells by projects needs four things from the Projects module: a project
value computed from its linked quotes and orders; the role each Organization plays in a project
(designer, installer, distributor and the like), shown on the project and on the Organization;
several reasons for closing a project, for won projects as well as lost ones, with a reminder to
complete the project's Organizations; and a custom field that opens a record in an external system.

**Amends** `specs/163-projects-and-tasks/spec.md` (that file is not edited):

| Statement of 163 | What changes |
| --- | --- |
| Assumption "Project value is entered by hand; it is not computed" | A value can be computed (FR-001 – FR-018). |
| User Story 1 scenario 6, FR-005: closing as lost requires *a* loss reason | One or more reasons (FR-031). |
| User Story 1 scenario 5: closing as completed records the time only | Reasons can be recorded too (FR-032, FR-033). |
| User Story 10 scenario 2: loss reasons with counts | A project counts once under each of its reasons (FR-037). |

It also amends `specs/192-organization-merge/spec.md`: the *value* a project merge lets the operator
choose is the manual value, and Organization roles and close reasons join its rules (*Edge Cases*).

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Quote** | A Quote Request linked to a project. |
| **Manual value** | The amount and currency a person or an integration enters on a project. The only project value today. |
| **Computed value** | An amount derived from the project's linked orders or quotes. Never entered. |
| **Value in effect** | The one of the two that the project shows, sorts by and is analysed by. |
| **Organization role** | What an Organization does in one project, from a list the operator keeps. **Not** a Project Role (what an *administrator* does in a project, 163) and not a permission. |
| **Close reason** | Why a project ended: a **win reason** for a completed one, a **loss reason** for a lost one. |

## What the platform does today *(measured on `master`, ddc85098a2)*

- A project's value is an amount with its currency, or nothing. It is typed in on *New project*. The
  API can change it later; the project's screen offers no way to.
- An order, a quote or an opportunity belongs to at most one project, and its Organization is one of
  the project's. Linking an order placed from a linked quote is a separate step done by hand.
- A quote's amount is one figure the Quote Requests module computes: net, over the lines, each at
  its agreed price or else the price the customer asked for. It can be absent (no line has a price)
  or marked *Partially agreed*.
- An order publishes its goods net (before any discount), its tax and its gross total. A discount is
  taken off the gross. The *Linked records* tab shows the gross total.
- Quote statuses are fixed: *Created from admin*, *Pending*, *Approved*, *Completed*, *Canceled*,
  *Expired*. Order statuses are the operator's own list; only a few, *Cancelled* among them, always exist.
- Order placement and status changes are announced to other modules, and so are a quote's
  modification by the operator, approval, cancellation and expiry. **Not announced**: a customer's
  own edit of a pending quote, and a quote becoming *Completed*.
- The Organizations of a project are chosen on *New project*. The API can change them later; the
  project's screen offers no way to.
- An opportunity in CRM already has a value that is either typed in or computed. Its rule adds
  orders and quotes together, orders at gross. This feature does not change it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — The project is worth what its quotes and orders say (Priority: P1)

A project manager links quotes to a project while it is negotiated and orders once it is won.
Nobody retypes amounts: before the first order the project is worth its latest quote, and from the
first order on it is worth its orders together. The list, sorting and analytics use the same figure.

**Why this priority**: a value typed once and never corrected makes the list order and every money
figure of project analytics wrong.

**Independent Test**: with values computed, link three quotes to a project and read the latest one's
amount on the project; link two orders and read their sum; unlink both and read the quote again.

**Acceptance Scenarios**:

1. **Given** a project with three counting quotes and no order, **When** it is read, **Then** its
   value is the amount of the latest quote.
2. **Given** the same project, **When** two orders are linked, **Then** its value is the sum of the
   two orders' net amounts and no quote adds to it.
3. **Given** a linked quote with an opportunity of its own, also linked, **Then** the opportunity
   adds nothing.
4. **Given** a project with two counting orders, **When** one is unlinked or cancelled, **Then** the
   value is the other's amount.
5. **Given** a linked quote whose lines an operator changes, **When** the project is read, **Then**
   its value follows the quote's new amount.
6. **Given** the latest quote is only partially agreed, **Then** the value is that quote's amount
   and is marked *Partially agreed*, as the quote is on *Linked records*.
7. **Given** a newer quote none of whose lines has a price, **Then** it is passed over and the next
   one counts.
8. **Given** a project with nothing to compute from, **Then** it has no computed value: not `0.00`.
9. **Given** a project with a manual value, **When** values become computed, **Then** the manual
   value is kept unchanged and is back if computing is switched off.
10. **Given** a computed value, **When** a user opens *Linked records*, **Then** they can tell which
    records it was computed from and at which net amounts, so the figures shown add up to it.

---

### User Story 2 — The value never says what the viewer may not read (Priority: P1)

An administrator who may view projects but not quotes opens a project with one linked quote. The
quote shows as *Unavailable*, as today. A project value equal to its amount would undo that.

**Why this priority**: with a single linked record the value *is* that record's amount; 163 FR-023
withholds that amount from somebody who may not read records of its kind.

**Independent Test**: as an administrator with `projects:read` and without the permission to read
quotes, open a project whose value comes from a quote; check the project, the list, the list sorted
by value, analytics and the change history.

**Acceptance Scenarios**:

1. **Given** a value computed from quotes and a viewer who may not read quotes, **When** they see the
   project anywhere, **Then** the value is shown as unavailable to them, with neither the amount nor
   the manual value in its place.
2. **Given** the same viewer, **When** they sort the list by value, **Then** such projects come last,
   with those without a value, and their position tells nothing.
3. **Given** the same viewer, **When** they read analytics, **Then** no amount includes such a
   project, and the figure says how many projects it left out.
4. **Given** a value computed from orders and a viewer who may read orders but not quotes, **Then**
   they see the value.
5. **Given** a viewer who may not see the project, **Then** nothing of it is shown, as today.

---

### User Story 3 — Who does what in the project (Priority: P1)

The operator keeps a list of Organization roles: *Designer*, *Installer*, *Distributor*. On a
project, each Organization is given its role. On the Organization's screen, the *Projects* section
says in which role it takes part in each project.

**Why this priority**: an operator that sells by projects follows the designer who specified the
product and the installer who fits it, not only the buyer.

**Independent Test**: add the role *Designer*; on an existing project add an Organization as
*Designer*; open that Organization and find the project with *Designer* beside it.

**Acceptance Scenarios**:

1. **Given** an administrator who may configure projects, **When** they open the project
   configuration, **Then** they can add, rename in every admin language, archive, restore and delete
   Organization roles.
2. **Given** a project, on creation or later, **When** a user who may edit it adds an Organization,
   **Then** they can give it a role or leave it without one.
3. **Given** an Organization on a project as *Designer*, **When** the *Projects* section of its screen
   is opened by somebody who may see the project, **Then** the project is listed with *Designer*.
4. **Given** a role used on a project, **When** it is archived, **Then** it stays on that project and
   is no longer offered; deleting it is refused.
5. **Given** an Organization with linked records on the project, **When** its role changes, **Then**
   the records stay linked; removing the Organization is still refused, as today.
6. **Given** an integration that sets a project's Organizations without naming roles, **When** it
   writes the set, **Then** every Organization that stays keeps its role.
7. **Given** a role is given, changed or taken away, **Then** the project's change history says so by
   the Organization's name and the role's name.

---

### User Story 4 — Why projects are won and lost (Priority: P2)

Whoever closes a project picks one or more reasons, whether it was completed or lost.

**Why this priority**: a project is rarely lost for one reason, and reasons for winning are not
recorded at all today.

**Independent Test**: close one project as lost with two loss reasons and another as completed with
two win reasons; read both on their screens; reopen one and confirm its reasons are cleared.

**Acceptance Scenarios**:

1. **Given** an open project, **When** it is closed as lost, **Then** at least one active loss reason
   is required and several can be chosen.
2. **Given** the operator keeps win reasons, **When** a project is closed as completed, **Then** the
   active win reasons are offered and several can be chosen.
3. **Given** the operator keeps no win reason, **When** a project is closed as completed, **Then**
   nothing is asked about reasons.
4. **Given** a closed project, **When** it is read, **Then** all its reasons are named; reopening
   clears them and the history keeps what they were.
5. **Given** a project lost with *Price* and *No decision*, **When** analytics are read, **Then** it
   counts once under each reason and once in the number of lost projects.
6. **Given** projects closed before this feature, **Then** each lost one keeps its reason and each
   completed one has none.
7. **Given** an integration that closes a project as lost with the single reason it names today,
   **Then** the close succeeds as before.

---

### User Story 5 — Reminded to complete the Organizations at close (Priority: P2)

When a project is closed, the operator wants its Organizations and their roles to be complete,
because this is the last moment somebody has them in mind.

**Independent Test**: close a project for one Organization and see the reminder; close it anyway.

**Acceptance Scenarios**:

1. **Given** the operator keeps Organization roles, **When** a project is closed with either outcome,
   **Then** a reminder to complete the project's Organizations is given, naming those it has and
   their roles.
2. **Given** the reminder, **When** the person closes the project anyway, **Then** it closes: the
   reminder never refuses.
3. **Given** the operator keeps no Organization role, **Then** there is no reminder.

---

### User Story 6 — Open the record in the external system (Priority: P3)

Some projects have a record in an external system. The operator adds a custom field for it; on the
project the value is a link that opens the record.

**Why this priority**: a text field already holds the identifier; only the click is missing.

**Independent Test**: define such a field, fill it on a project and follow the link.

**Acceptance Scenarios**:

1. **Given** the field is defined and filled, **When** the project is opened, by a reader or an
   editor, **Then** the value is a link that opens the record in a new tab.
2. **Given** a value that would not make a web address, **When** it is saved, **Then** it is refused
   and the field is named.

---

### Edge Cases

- **A quote in a draft state.** A quote prepared by the operator and not yet shared with the customer
  counts like any other: customers see nothing of a project.
- **A rejected quote** is a *Canceled* one, whoever cancelled it. **A quote submitted again** is a new
  quote; until somebody links it, the project does not know it.
- **A quote becomes an order.** The order counts once it is linked, by hand or by itself (OQ-11). Until
  then the project keeps the quote's amount: a *Completed* quote counts.
- **All linked orders are cancelled** — see OQ-4.
- **Goods are returned or an order is refunded.** The order's amount does not change, so neither does
  the project's value.
- **An order in a status of the operator's own** counts like any other that is not *Cancelled*.
- **Records in several currencies, or in another currency than the manual value** — see OQ-6. Nothing
  is ever converted and amounts in two currencies are never added.
- **An internal project** has no Organization, so nothing can be linked: it has no computed value.
- **Quote Requests is switched off.** A value computed from quotes shows as unavailable to everybody,
  as the quotes themselves do, and returns with them. A value computed from orders is unaffected.
- **Projects is switched off and on again.** Values follow what happened meanwhile, without anybody
  opening each project.
- **A closed project** keeps following its records, like a closed opportunity in CRM: an order linked
  after completion counts.
- **Two projects are merged.** The linked records move, so the survivor's computed value is computed
  over both sets. The merge preview offers the choice of the *manual* value only. The archived
  duplicate shows no computed value.
- **Both merged projects name the same Organization.** The survivor's role wins, and a missing one is
  filled from the duplicate. An Organization only the duplicate has joins with its role.
- **Two Organizations are merged.** The surviving Organization keeps its own role on a project both
  take part in, or takes the duplicate's if it had none; on the others it takes the duplicate's.
- **The last active win reason is archived.** Completing stops asking.
- **An Organization role is renamed.** Every project shows the new name; past history entries keep
  the name they were recorded under.
- **A customer** sees nothing of this on the storefront.

## Requirements *(mandatory)*

### Functional Requirements

**A. Computed value**

- **FR-001**: System MUST compute a project's value from its linked records as follows: with at least
  one counting order, the sum of the counting orders' net amounts; otherwise, the amount of the
  latest counting quote; otherwise, none. Orders and quotes are never added together.
- **FR-002**: Opportunities MUST NOT count in any case.
- **FR-003**: Which projects have the computed value in effect, and whether a person can put a manual
  value above it: [NEEDS CLARIFICATION: OQ-2 — one module setting, a choice per project, or both].
- **FR-004**: The default after upgrade MUST be the manual value, for existing projects and for
  existing deployments: nothing changes until the operator chooses otherwise.
- **FR-005**: No computation may change or clear a manual value. A write of a project's value through
  any existing way in MUST keep working and change the manual value only.
- **FR-006**: Which quotes count and which is the latest:
  [NEEDS CLARIFICATION: OQ-3 — whether canceled and expired quotes count, and by which date].
- **FR-007**: A quote without an amount (no line has a price) MUST be passed over. A quote's amount
  MUST be the one the Quote Requests module publishes; Projects MUST NOT compute its own. A value
  from a quote whose lines are not all agreed MUST carry the same marker the quote does.
- **FR-008**: Which orders count: [NEEDS CLARIFICATION: OQ-4 — all but cancelled or a chosen set, and
  what a project is worth when none is left]. Returns and refunds do not change the amount.
- **FR-009**: The net amount of an order: [NEEDS CLARIFICATION: OQ-5 — goods only, or the whole order
  without tax].
- **FR-010**: A computed value has exactly one currency. Which one, and what happens to a linked
  record in another: [NEEDS CLARIFICATION: OQ-6]. No amount is converted, and a record left out for
  its currency MUST be named on the project to a viewer who may read it.
- **FR-011**: The value in effect MUST be the one shown on the project, in the list and in the
  project's data for other modules and API clients, sorted by, and used by every money figure of
  analytics. The project MUST say whether it is computed, and from orders or from a quote.
- **FR-012**: The project's screen MUST show the value that its links and their records give at that
  moment. The list, sorting and analytics MUST follow a link, an unlink, a status change of a linked
  record and an operator's change of a quote within one minute.
- **FR-013**: A change that no module announces (today, a customer's own edit of a pending quote) MUST
  reach the list, sorting and analytics at the latest when the project is next opened or its value is
  next computed, as for a computed opportunity.
- **FR-014**: After the operator changes what values are computed for, and after Projects or Quote
  Requests is switched on again, every affected project MUST be brought up to date without being
  opened.
- **FR-015**: A viewer MUST be given a computed value only if they may read records of the kind it was
  computed from (orders or quotes). Otherwise it is unavailable to them, distinguishable from "no
  value", and MUST NOT be inferable from sorting, analytics, history, or the data given to another
  module on their behalf. This follows 163 FR-023.
- **FR-016**: A money figure of analytics MUST say how many projects it left out because their value is
  not available to the viewer, apart from those without a value.
- **FR-017**: A change of the computed value is not an entry in the project's history: the link, the
  unlink or the record's own change is. A change of the manual value stays in history as today.
- **FR-018**: *Linked records* MUST show, for each record the value was computed from, that it counts
  and the net amount it counts at, to a viewer who may read that record.
- **FR-019**: An order placed from a quote linked to a project:
  [NEEDS CLARIFICATION: OQ-11 — joins the project by itself, or is linked by hand].

**B. Organization roles**

- **FR-020**: System MUST provide a list of Organization roles kept by administrators who may
  configure projects, with names per admin language and the same operations and rules as Project Roles
  and loss reasons (add, rename, archive, restore, delete only if unused).
- **FR-021**: The list MUST be empty on installation and after upgrade; the platform ships no role.
- **FR-022**: A user who may edit a project MUST be able to add and remove its Organizations and set
  their roles on *New project* and, afterwards, on the project's screen, under the rules of today: only
  Organizations within the user's reach, and none removed while a record of it is linked.
- **FR-023**: How many roles an Organization can hold in one project:
  [NEEDS CLARIFICATION: OQ-7 — one or several]. A role is always optional.
- **FR-024**: The project MUST show each Organization with its role. The *Projects* section of the
  Organization's screen MUST show the Organization's role in each project listed.
- **FR-025**: An Organization role MUST NOT grant or withdraw any permission.
- **FR-026**: Whether an Organization that only has a role decides who sees the project, as every
  Organization of a project does today (163 FR-004):
  [NEEDS CLARIFICATION: OQ-1 — keep the rule, or exempt some Organizations].
- **FR-027**: Existing requests that name a project's Organizations without roles MUST be accepted
  unchanged and MUST NOT clear the role of an Organization that stays.
- **FR-028**: Every change of an Organization's role MUST be recorded in the project's history.
- **FR-029**: Merging projects and merging Organizations MUST carry the roles as *Edge Cases* says.

**C. Close reasons and reminder**

- **FR-030**: System MUST keep win reasons as a list of their own beside loss reasons, with the same
  operations and rules. The win list MUST be empty on installation and after upgrade.
- **FR-031**: Closing as lost MUST require at least one active loss reason and accept several, each
  once. The optional comment stays.
- **FR-032**: Closing as completed MUST offer the active win reasons and accept several, each once; it
  MUST ask nothing while there is none.
- **FR-033**: Whether a win reason is required while the operator keeps some:
  [NEEDS CLARIFICATION: OQ-8].
- **FR-034**: The project MUST show all its close reasons. Reopening MUST clear them and history MUST
  keep them.
- **FR-035**: A client that closes a project as lost with one reason as today MUST succeed, and one
  that reads the single loss reason MUST still find one: the first of the chosen, in list order.
- **FR-036**: Loss reasons already recorded MUST be kept.
- **FR-037**: The loss-reasons figure of analytics MUST count a project once under each of its reasons,
  with each share taken of all lost projects, and MUST say that shares can add up to more than 100 %.
- **FR-038**: On closing with either outcome, a non-blocking reminder to complete the project's
  Organizations MUST be given while at least one Organization role is active. Who gets it and how:
  [NEEDS CLARIFICATION: OQ-9].

**D. A custom field that opens an external record**

- **FR-039**: How a custom field value becomes a link, or whether this stays with deployments:
  [NEEDS CLARIFICATION: OQ-10]. FR-040 and FR-041 apply if the platform provides it.
- **FR-040**: On a project the link MUST be shown to readers and editors alike and MUST open in a new
  tab. Other record types that take custom fields MAY show the plain value until they adopt it; a
  customer or an API client is given the stored value as today.
- **FR-041**: Only `http` and `https` addresses may become links. A value that gives no such address
  MUST be refused on save.

**Platform conformity**

- **FR-042**: Parts A, B and C MUST follow the Projects module's own switch: off, none of it answers; on
  again, all of it is back unchanged. Part D belongs to Custom fields, which cannot be switched off.
- **FR-043**: No new permission is introduced. Lists need `projects:configure`; Organizations, roles
  and closing need `projects:write`.
- **FR-044**: New configuration screens MUST be reachable from the command palette, and every new text
  MUST exist in English and Polish, as MUST the module's documentation.
- **FR-045**: Every change to published requests, answers, events and module interfaces MUST be
  additive. A client that ignores this feature MUST work as before on a deployment that has not
  turned it on.

### Key Entities

- **Project**: gains a computed value beside the manual one, what it was computed from (orders or a
  quote), and zero or more close reasons in place of at most one loss reason.
- **Project Organization**: an Organization taking part in a project; gains its role.
- **Organization role**: name per language, order, archived or not. Platform-wide list.
- **Close reason**: as a loss reason today; belongs to either the win list or the loss list.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On a seeded set of at least 50 projects covering every rule of FR-001 – FR-010, 100 % of
  computed values equal the hand-computed ones, in the project, the list and analytics alike.
- **SC-002**: After a link, an unlink or a status change, the list shows the new value within one
  minute, in 100 % of a test run of 100 changes.
- **SC-003**: A viewer without the permission to read quotes cannot obtain the amount of a linked quote
  through any of: project, list, sorting, analytics, history, module interface.
- **SC-004**: From an Organization's screen, a user sees in which role it takes part in each listed
  project without opening the project.
- **SC-005**: A project can be closed with two reasons in under 30 seconds.
- **SC-006**: After the upgrade, with nothing configured, every project shows the same value, reasons
  and Organizations as before, and every existing API request gets the answer it got before, apart
  from added fields.
- **SC-007**: The list of 1 000 projects sorted by a computed value opens in under 2 seconds (163
  SC-008).

## Out of scope

- Currency conversion.
- Changing how an opportunity's value is computed in CRM.
- Analytics of win reasons, filtering the project list or analytics by Organization role, and a comment
  on completed projects.
- Editing the *members* of a project after its creation on its screen.
- The value-in-effect history over time (what a project was worth on a past day).
- What a deployment adds of its own: the role and reason values, address and postal-code lookup,
  dictionaries kept as custom fields, limiting who can be chosen as a member, importing data from an
  external system, and anything a customer sees of a project.

## Assumptions

- "One currency per project" is the operator's way of working, not something the platform enforces
  today; the platform must still behave when a record breaks it (OQ-6).
- A closed project's value keeps following its records, as a closed opportunity's does. A figure frozen
  at close was considered and left out as the larger change.
- One minute (FR-012) is a target set here, not a requested figure.
- *Price* as both a win and a loss reason is two entries, one in each list.
- Sorting by value compares amounts regardless of currency, as today.
- Existing custom field types (text, number, yes/no, date, one or several choices) show a value as
  plain text; none can be a link. A deployment could do it without this feature by adding a panel of
  its own to the project's screen that reads a text field and renders the link, for that screen only.

## Open questions

Each option marked *(recommended)* is a proposal, not a ruling. Answers come from the owner.

- **OQ-1 — Do Organizations with a role decide who sees the project?** Today an administrator limited to
  certain Organizations sees a project only if they reach *every* one of its Organizations, and can
  add only Organizations they reach. Adding an installer another representative looks after would hide
  the project from the first one; the first one could not add it at all.
  **A** *(recommended)*: keep the rule for every Organization. **B**: an Organization marked as only
  taking part neither limits who sees the project nor allows records to be linked under it; its name
  is then shown to people who do not reach it. **C**: as A, but any representative who sees the project
  may add an Organization out of their reach, by exact name or tax number.
- **OQ-2 — Computed or manual?** **A** *(recommended)*: one module setting, manual by default; when
  computed, it applies to all projects and nobody can override it. **B**: a choice per project, as for
  opportunities, with the setting giving the default for new ones. **C**: the setting, and a manual
  value shows (marked as an estimate) while a project has nothing to compute from.
- **OQ-3 — Which quotes count, and which is the latest?** A lost project usually holds only canceled or
  expired quotes; if these never count, "value of lost projects" in analytics is empty.
  **A** *(recommended)*: the most recently created quote that is not canceled or expired; if there is
  none, the most recently created one whatever its status. **B**: canceled and expired quotes never
  count. **C**: the most recently created quote, whatever its status.
- **OQ-4 — Which orders count?** **A** *(recommended)*: every order except cancelled ones; with only
  cancelled orders, the quote rule applies again. **B**: as A, but with only cancelled orders the
  project has no value. **C**: only orders in statuses the operator chooses, as in CRM.
- **OQ-5 — What is an order's net amount?** **A** *(recommended)*: the goods, net, before an order
  discount and without delivery — the same basis as a quote's amount. **B**: the whole order without
  tax: goods, delivery and surcharge, less the discount.
- **OQ-6 — Currencies.** **A** *(recommended)*: the value takes the currency of the latest counting
  quote, or of the earliest placed counting order; orders in another currency are left out and named
  on the project. **B**: linking a record in another currency than those already linked is refused.
  **C**: with records in several currencies there is no computed value, and the project says why.
- **OQ-7 — One role or several per Organization in a project?** **A** *(recommended)*: one, as the
  request describes it. **B**: several, as members can hold several Project Roles; a firm that both
  designs and installs then needs no combined role.
- **OQ-8 — Is a win reason required on completing?** **A** *(recommended)*: yes, once the operator keeps
  at least one active win reason; integrations that complete projects must then send one. **B**: always
  optional. **C**: required on the screen, optional through the API.
- **OQ-9 — The reminder at close.** **A** *(recommended)*: shown in the closing window to whoever closes
  the project, listing its Organizations and roles. **B**: a notification, after the close, to the
  members holding a Project Role the operator chooses. **C**: both.
- **OQ-10 — The link to an external record.** **A** *(recommended if the external address can be built
  from the identifier)*: a text field can carry an address pattern; people enter the identifier only.
  **B**: a text field can be marked as a web address; people paste the whole address. **C**: nothing in
  the platform; the deployment adds its own panel.
- **OQ-11 — Does an order placed from a linked quote join the project by itself?** Today it does not:
  until somebody links it, the project keeps showing the quote's amount. An opportunity already takes
  such an order in. **A** *(recommended)*: yes, when the order's Organization is one of the project's
  and the order is in no other project. **B**: no; orders are linked by hand.

## Dependencies

- **Orders** — always present; amounts, statuses, announcements of status changes.
- **Quote Requests** — can be switched off; the published amount and statuses.
- **Custom fields** — always present; part D only.
- **Record merge** (`specs/192-organization-merge/`) — roles and reasons join its rules for projects
  and Organizations.
- **CRM** — not needed; opportunities never count.
