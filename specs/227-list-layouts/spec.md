# Feature Specification: List layouts, and the columns, search and filters a sales team needs

**Feature Branch**: `feat/227-list-layouts`
**Created**: 2026-12-29
**Status**: Draft. Owner answers received 2026-12-30 (§ *Clarifications*); Q-16 is open and holds slice 4 only. Task: Endora Hub `TM-225`
**Input**: A deployment uses the admin lists of organizations, quote requests, orders and projects as
its daily sales tool. The lists lack columns and filters its people work by, and forget which columns
a person chose. Each administrator should keep their own layout without saving anything, and somebody
with the right to do so should set the layout a group of colleagues starts with. Overriding constraint from the
owner: **no new column, filter or search may reveal a quote hidden from the reader.**

Tags: `[platform]` is built here. `[panel config]` is what an operator sets in the Admin UI, with no
code. `[instance]` is done in a deployment's own module, never in core (Constitution XV).
`(Q-n)` marks a requirement written on a recommended default that an open question can change.

## Vocabulary

- **Layout**: which columns a list shows, and in which order. Nothing else.
- **Staff group**: a named set of administrators, for example a department. Not a role, and it grants
  nothing. It is built by `specs/226-department-tasks/`, not here.
- **Own layout** / **group default** / **built-in layout**: one administrator's; the one set for a staff group;
  the one the platform ships.
- **Identifying column**: a column that names the record and links to it. Projects has two: number and title.
- **Structural column**: row selection and row actions.
- **Contextual column**: one a filter brings with it. Today only *Waiting because*, on organizations
  filtered to pending verification.
- **Hidden quote**: a quote the reader may not see, for any reason: `quote_requests.visibility`
  (`specs/222-quote-request-visibility/`), organization reach, or no permission to read quotes.
- **Source quote**: the quote an order was placed from.

## What exists today *(measured on `master`, 8dbd3374ed; checked again on 2026-12-30, 182ca08d91)*

| List | Has | Lacks |
| --- | --- | --- |
| Organizations | Fixed columns; search by name and tax ID; status and custom-field filters. The answer already carries address, tax ID and parent | Column picker, saved views, address, tax ID column, account managers, branch marker |
| Quote requests | Column picker, saved views; total (net); sort by last change and total | Created and salesperson columns; filters by salesperson, created and amount; product search; sort by created |
| Orders | Column picker, saved views; gross total; search also finds an external system's number | Source quote number, salesperson, net amount and external reference columns; filters by salesperson and net amount |
| Projects | Fixed columns, managers among them; saved views of filters and sort | Column picker, custom-field columns |

- A column choice lasts until the page is reloaded. A saved view stores columns in the order they were
  clicked; every list ignores that order and draws the built-in one.
- Administrator preferences (`specs/164-admin-user-preferences/`) follow a person across devices and
  are not audited. There are no staff groups yet.
- **Quotes.** A line stores the product id, variant id and a snapshot of the name, **no code**. The
  catalogue answers other modules by whole code only, optionally ignoring letter case, never by a
  fragment. An operator who approves, revises or cancels a quote becomes its assignee.
  A quote the customer submits again keeps its assignee, unless the organization has an eligible account
  manager of its own.
- **Orders.** An order stores at most one source quote, as an id. It stores no salesperson, only who
  placed it on the customer's behalf. It stores its goods' net value before the discount; the net
  discount is stored per line. Status counts honour the search; the CSV export uses the list's own query.
- **An order's own screen** names its source quote and links to it. A quote hidden from the reader reads as
  none there. The order list does neither.
- **Account managers** of an organization can be read only with `organizations:assign-sales-rep`.
- **Custom fields.** A field can be marked as a list filter, not as a column. A field's admin access
  (`edit`, `read`, `hidden`) says how a form offers it. It is **not** access control.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - My list stays as I left it (Priority: P1)

An administrator hides two columns, adds one and moves another. Nothing asks them to save.

**Why this priority**: every other story adds columns, which are only useful if people can choose them.

**Independent Test**: change the organization list, sign in on another device, see the same layout;
restore the default.

**Acceptance Scenarios**:

1. **Given** an administrator hid, added and moved columns, **When** they open the list the next day on
   another device, **Then** it shows the same columns in the same order.
2. **Given** an own layout, **When** they choose *Restore default*, **Then** the own layout is gone and
   the list shows their staff group's default, or the built-in layout if there is none.
3. **Given** a stored layout naming a column that no longer exists, **When** the list opens, **Then** it
   shows the other columns and no error.
4. **Given** a release adds a column, **When** somebody with an own layout opens the list, **Then** the
   column is not shown, and the picker offers it.
5. **Given** only a keyboard, or a phone, **When** they change and reorder columns, **Then** every step
   can be done, and each move is announced to a screen reader.
6. **Given** an own layout, **When** they apply a saved view that names columns, **Then** the list shows
   the view's columns, and shows the own layout again once the view is cleared.
7. **Given** the layout cannot be stored, **When** they change a column, **Then** the list shows the
   change, says it was not remembered, and keeps working.

### User Story 2 - A hidden quote stays hidden (Priority: P1)

A salesperson who sees only their own quotes looks at an order placed from a colleague's quote.

**Why this priority**: the owner's overriding constraint; each new column here could break it.

**Independent Test**: two orders alike except that one has a hidden source quote; compare every answer
of the order list for the two.

**Acceptance Scenarios**:

1. **Given** an order whose source quote is hidden, **When** the reader opens the list, **Then** its
   source quote cell is empty, as for an order with none.
2. **Given** the same order, **When** the reader searches for that quote's exact number, **Then** the
   rows, total and status counts are those of a number that does not exist, and so is the CSV export.
3. **Given** a hidden quote holds a product, **When** the reader searches quotes by it, **Then** neither
   the rows nor the total show that the quote exists.
4. **Given** a colleague is assigned only to hidden quotes, **When** the reader opens the quote list's
   salesperson filter, **Then** that colleague is not offered.

### User Story 3 - Find the order by the quote number (Priority: P1)

A customer calls and knows only the number of their quote.

**Why this priority**: today the salesperson cannot find the order at all from that number.

**Independent Test**: place an order from a quote, search the order list for the quote's number.

**Acceptance Scenarios**:

1. **Given** an order placed from a quote the reader may see, **When** they search by the quote's number
   or a part of it, **Then** the order is found, and its source quote number links to the quote.
2. **Given** the list, **When** they show net amount, salesperson and external reference, **Then** each
   order shows them, and the reference stays empty until an external system has given one.
3. **Given** a salesperson and a net amount range, **When** both filters are set, **Then** the rows, the
   total, the status counts and the CSV export hold only the orders matching both.
4. **Given** Quote Requests is switched off, **When** the list opens, **Then** no source quote column is
   shown or offered, and the search works as if it had never been there.

### User Story 4 - A department starts with the right columns (Priority: P2)

A sales manager arranges the order list once for everybody in the sales department.

**Why this priority**: saves each person the setup, but each can do it alone after story 1. Waits for
staff groups.

**Independent Test**: set a default for a staff group; compare two members, one with an own layout.

**Acceptance Scenarios**:

1. **Given** a permitted administrator, **When** they set the layout on their screen as a staff group's
   default, **Then** every member with no own layout sees it the next time they open the list.
2. **Given** a member with an own layout, **When** the default changes, **Then** their list does not change.
3. **Given** an administrator without the permission, **When** they open the list, **Then** no such
   action is shown, and the server refuses a direct call.
4. **Given** a default is set, changed or removed, **When** the audit log is read, **Then** one entry
   names who, which group, which list, and the columns before and after.
5. **Given** a member of two groups that both have a default for the list, **When** they open it, **Then**
   the same one of the two is used every time, by the rule of FR-063.

### User Story 5 - Organizations show who and where (Priority: P2)

**Why this priority**: the list opened most often, and the one with the fewest columns.

**Independent Test**: show address, tax ID, account manager and the branch marker for a head office and
its branches, as an administrator who reaches all of them and as one who does not.

**Acceptance Scenarios**:

1. **Given** an organization with two account managers, **When** the column is shown, **Then** both are
   named in one cell.
2. **Given** a branch whose head office the reader may see, **When** the marker is shown, **Then** it
   says *Branch* and names its direct parent; an organization with branches says *Head office*.
3. **Given** a branch whose head office is out of the reader's reach, **When** the marker is shown,
   **Then** it says *Branch*, names nobody, and does not look like a head office.
4. **Given** a branch with no account manager and a head office with one, **When** the column is shown,
   **Then** it names the head office's manager, marked as inherited.
5. **Given** filters, search and columns, **When** the reader saves them as a view, **Then** the view
   behaves as on the order list (`specs/147-saved-views/`).

### User Story 6 - A deployment gets its own columns without code (Priority: P2)

**Why this priority**: the fields a sales team works by differ per deployment.

**Independent Test**: mark a custom field of an organization as a list column and show it.

**Acceptance Scenarios**:

1. **Given** a custom field marked as a list column, **When** a reader holding `custom_fields:read` opens
   the picker, **Then** the field is offered under its label in their language, and is not shown until chosen.
2. **Given** a reader without `custom_fields:read`, **When** they open the list, **Then** the column is
   neither offered nor shown, and the values of quotes, orders and projects are not in the answer.
3. **Given** the mark is removed, **When** a layout names the column, **Then** the list ignores it; when
   the mark returns, so does the column.

### User Story 7 - Narrow quotes to the ones I need (Priority: P2)

**Why this priority**: the quote list works today; this makes it faster.

**Independent Test**: quotes holding products A, A+B and A+B+C; search for A and B.

**Acceptance Scenarios**:

1. **Given** those quotes, **When** the reader searches for products A and B, **Then** the second and the
   third are listed and the first is not.
2. **Given** a quote line for a variant, **When** the reader searches by the variant's code, **Then** the
   quote is found; a line for another variant of that product is no match.
3. **Given** salesperson, created date range and net amount range, **When** all are set, **Then** only
   quotes matching all of them are listed, and the total agrees.
4. **Given** the reader sorts by created, **When** they change pages, **Then** no quote repeats or is skipped.

### User Story 8 - Projects use the same layout (Priority: P3)

**Why this priority**: waits for another feature that changes the same list.

**Independent Test**: arrange the project list, reload; repeat as a reader for whom a value is unavailable.

**Acceptance Scenarios**:

1. **Given** the project list, **When** the reader changes columns, **Then** stories 1 and 6 hold there
   too, and story 4 once staff groups exist.
2. **Given** the list, **When** the reader follows a project's title, **Then** the project opens.
3. **Given** a project value unavailable to the reader, **When** the column is shown or sorted by,
   **Then** it says *unavailable* and its position tells nothing.

### Edge Cases

- **Two devices at once**: the last change stored wins, per list; another list's layout is untouched.
- **A staff group is deleted or archived, or somebody leaves it**: the default no longer applies to them;
  without an own layout they get the next layer. A deleted group's defaults go with it; an archived
  group's return when it is restored.
- **A layout names nothing the reader can use**: the list falls to the next layer (FR-002).
- **A column is unavailable for a while** (module off, permission missing, mark removed) and the layout
  is changed meanwhile: its entry is kept, and it returns when available.
- **A shared view filters by a salesperson the loader cannot be told of**: the list is narrowed by it, and
  the filter shows *unavailable* in place of the name.
- **A deactivated administrator** is still named on their records and can be filtered by.
- **An organization was deleted**: its account managers are named nowhere. Its orders show an empty
  salesperson and are found by *Nobody assigned*.
- **A quote with no price** has no amount and matches no amount range. An amount of 0.00 matches 0.
- **The same product is searched twice**, or two terms match one line: each term is judged alone, so one
  line may satisfy both.
- **A product was deleted, or its code changed**: the name on the quote still finds it. A code finds it
  by the product's present code, or by the last one a deleted product held.
- **An order with references from two external systems** shows both, each with its system.

## Requirements *(mandatory)*

### Shared layout

- **FR-001** `[platform]` The organization, quote request, order and project lists MUST share one layout
  control: show, hide and reorder columns, and *Restore default*. It MUST be one Admin UI kit component
  built from existing primitives (Constitution IX), not one per module.
- **FR-002** `[platform]` A list MUST show the administrator's own layout, else their staff group's
  default (from slice 4 on),
  else the built-in one. The built-in layout of every list MUST stay what it is today, so an upgrade
  changes no screen.
- **FR-003** `[platform]` A change MUST be remembered at once, without a save step, per administrator and
  list, and on every device they sign in on. (Q-1)
- **FR-004** `[platform]` *Restore default* MUST delete the own layout. A later group default then applies.
- **FR-005** `[platform]` A stored column the list does not know, or cannot offer this reader, MUST be
  ignored on read without an error, and MUST NOT be lost when the layout is next stored.
- **FR-006** `[platform]` A column added by a release or by configuration MUST NOT appear in a stored
  layout by itself. The picker MUST offer it.
- **FR-007** `[platform]` An identifying column MUST NOT be hideable, and MUST link to the record. On
  projects the title, plain text today, becomes a link as the number is.
- **FR-008** `[platform]` **Structural columns are outside the layout.** Row selection and row actions
  MUST NOT be listed in the picker, hidden, reordered or stored, in an own layout, a group default or a
  saved view. A contextual column is outside it too: the filter that brings it decides.
- **FR-009** `[platform]` Showing, hiding and reordering MUST work by keyboard, by touch and on a phone,
  without dragging, and MUST be announced to a screen reader. On a phone the cards MUST follow the layout's order.
- **FR-010** `[platform]` A layout MUST hold column ids and their order only: no value, filter, sort or
  record. It MUST grant nothing: what a reader may see is decided by the list's answer, whatever the
  layout names. The server MUST bound a layout's size.
- **FR-011** `[platform]` A list MUST open in the reader's layout, without first showing another one. If
  layouts cannot be read, it MUST open in the built-in layout; if one cannot be stored, the list MUST
  keep the change on screen and say it was not remembered.
- **FR-012** `[platform]` The own layout is a preference and MUST NOT be audited, as the preferences of
  `specs/164-admin-user-preferences/` are not.
- **FR-013** `[platform]` The pending-verification queue is the organization list with a filter, and MUST
  share its layout.

### Saved views (amends `specs/147-saved-views/`)

- **FR-014** `[platform]` Applying a view that names columns MUST show them for as long as the view is
  selected, and MUST NOT change the own layout. Clearing the view MUST bring the layout of FR-002 back.
  A column changed meanwhile lasts until then, unless saved in a view. (Q-15)
- **FR-015** `[platform]` A view that names no columns MUST leave the layout of FR-002 in place. This
  replaces the fallback to the default columns in 147 FR-012.
- **FR-016** `[platform]` A view saved from now on MUST keep its column order. A view saved earlier MUST
  keep rendering in the built-in order, so the two MUST be told apart. Lists outside this feature that
  use the same saved-view control MUST behave as before.
- **FR-017** `[platform]` Organizations MUST get saved views under the rules of 147. They capture status,
  search, custom-field filters and columns, and need the permission that opens the list.

### Group defaults (slice 4, waits for staff groups)

- **FR-018** `[platform]` A permitted administrator MUST be able to set the layout on their screen as the
  default of a chosen staff group for that list, and to remove it. There are no defaults per role. (Q-5)
- **FR-019** `[platform]` A group default MUST hold columns and order only. (Q-6)
- **FR-020** `[platform]` Setting or removing a default MUST need a permission of its own, listed on
  `/admin-roles`, and the server MUST enforce it. The saved views' "platform admin" rule MUST NOT be
  reused: it covers every role but `sales_representative`. (Q-7)
- **FR-021** `[platform]` Setting and removing MUST run through the Command Bus with one audit entry
  naming group, list and columns before and after (Constitution XIII).
- **FR-022** `[platform]` A changed default MUST reach only members of the group with no own layout. The
  action MUST say so before it is confirmed.
- **FR-023** `[panel config]` Which groups have a default, and what is in it, is the operator's choice.
  The platform MUST ship none.
- **FR-063** `[platform]` An administrator in several groups with a default for the same list MUST get one
  of them, chosen by a fixed rule and never by chance; layouts are not merged. (Q-16, open)
- **FR-064** `[platform]` Staff groups and their members MUST be those of `specs/226-department-tasks/`,
  read through its port. This feature MUST NOT add a group or a membership of its own.

### Organizations

- **FR-024** `[platform]` The list MUST offer the columns address, city, tax ID, account managers and
  head office/branch, all outside the built-in layout. (Q-14 for city)
- **FR-025** `[platform]` *Account managers* MUST name every administrator assigned to the organization
  itself, in a stable order. With none, it MUST name those of the nearest organization above it that has
  any and is in the reader's reach, marked as inherited. The salesperson filter follows the same rule. (Q-12)
- **FR-026** `[platform]` Reading a page MUST take the same number of reads for account managers and for
  the marker, however many rows it has.
- **FR-027** `[platform]` The marker MUST say *Branch* for an organization with a parent, also when it has
  branches of its own; *Head office* for one without a parent and with a branch in the reader's reach;
  and nothing for any other. *Branch* MUST name the direct parent, subject to FR-057.

### Custom fields as columns

- **FR-028** `[platform]` A custom field of an organization, quote request, order or project MUST have an
  option *Offer as list column*, off by default and independent of the list-filter option. Setting it on
  another record type, or on a page builder field, MUST be refused. A record type gets the option in the
  slice in which its list shows the columns, not before.
- **FR-029** `[platform]` The option MUST only offer the column in the picker. A field whose admin access
  is `hidden` MUST NOT be offered; `read` and `edit` MUST be. This is a display rule: it does not protect
  the value, which the API answers as before.
- **FR-030** `[platform]` The columns MUST be offered only to holders of `custom_fields:read`. The quote,
  order and project list answers carry no custom-field values today: they MUST carry only the values of
  offered fields, and only to those holders. The organization list's answer stays as it is.
- **FR-031** `[platform]` A cell MUST show the option's label for a choice field, a localized date or
  number, and a link for a web-address field once `specs/223-project-value-and-parties/` adds that kind
  (none exists today). Long text is shortened, with the whole text reachable by keyboard. These columns
  are not sortable.
- **FR-032** `[panel config]` The operator decides which fields are columns. This is how a deployment adds
  a quote subject (Q-8), a payment term (Q-13), a region or an address in an external web system.
- **FR-033** `[instance]` A value owned by an external system MUST be written into a read-only custom
  field by the deployment's own module. Core MUST NOT name the system or the field.

### Quote requests

- **FR-034** `[platform]` The list MUST offer the columns *Created* and *Salesperson*, and sort by
  created in both directions.
- **FR-035** `[platform]` The salesperson of a quote is its assignee. With none, the cell MUST be empty;
  nobody is put in their place. (Q-3)
- **FR-036** `[platform]` The list MUST filter by one or more salespeople, *Nobody assigned* among the
  choices; by a range of created dates; and by a range of net amount. Both days of the date range are
  included, as whole days in the platform's reporting time zone, the rule
  `specs/225-quote-decline-reasons/` sets for this list's closing period.
- **FR-037** `[platform]` The amount filter MUST compare the amount the row shows, bounds included, in
  one currency chosen beside the range. (Q-10)
- **FR-038** `[platform]` The list MUST offer a product search, apart from the text search, with up to
  three terms. A quote matches when it holds **every** term, each on some line.
- **FR-039** `[platform]` A term MUST match a line by the code or name of its product, by the code of its
  variant, or by the product name or variant label stored on the line, as a fragment, ignoring letter case. A variant's code MUST
  NOT match another variant's line. (Q-11)

### Orders

- **FR-040** `[platform]` The list MUST offer the columns source quote number, salesperson, net amount
  and external reference, all outside the built-in layout.
- **FR-041** `[platform]` The salesperson of an order is the account managers of its organization, as in
  FR-025, at the time of reading. (Q-2)
- **FR-042** `[platform]` The net amount MUST be the goods' net value before the discount, without
  delivery and payment surcharge: the amount an order counts at in
  `specs/223-project-value-and-parties/`. Its label MUST say so. (Q-9)
- **FR-043** `[platform]` The list MUST filter by one or more salespeople, *Nobody assigned* among the
  choices, and by a net amount range under the rule of FR-037. The gross range stays.
- **FR-044** `[platform]` The text search MUST also find an order by its source quote's number or a part
  of it. There is no separate quote filter and no sort by source quote.
- **FR-045** `[platform]` *External reference* MUST show the number each external system gave. The
  existing search already finds it.
- **FR-046** `[platform]` The CSV export MUST keep its columns. It follows the list's new filters and
  search, as it follows the present ones.

### Projects

- **FR-047** `[platform]` Once the value of `specs/223-project-value-and-parties/` is on `master`, the
  project list MUST get the shared layout and custom-field columns. Its *Managers* column
  is the project coordinator; no second column is added.
- **FR-048** `[platform]` The list MUST show and sort by the value in effect as 223 defines it for the
  reader. It MUST NOT show or sort by the raw stored amount.
- **FR-049** `[instance]` Whoever adds a project's region MUST store it as a project custom field, or
  bring its own column, sort and filter. This feature derives no region from an address.

### Visibility

- **FR-050** `[platform]` Every new column, filter, sort and search of the quote list MUST apply after
  `quote_requests.visibility` and organization reach, in the rows and in the total alike.
- **FR-051** `[platform]` For an order whose source quote is hidden, the order list MUST answer exactly
  as for an order with none: no number, no id, no mark. The number MUST NOT match a search. (Q-4)
- **FR-052** `[platform]` FR-051 MUST hold for the rows, the total, both status counts, every sort, the
  pages and the CSV export, its row count included.
- **FR-053** `[platform]` A reader with neither `rfqs:read` nor `rfqs:handle` MUST NOT be offered the
  source quote column, and their search MUST NOT match quote numbers. (Q-4)
- **FR-054** `[platform]` The decision MUST be made by Quote Requests, for the reader of the request.
  Orders MUST NOT copy the rule. If it cannot be decided, the request MUST fail, not answer more (222 FR-007).
- **FR-055** `[platform]` The quote list's salesperson filter MUST name only administrators assigned to a
  quote the reader may see; the order list's, only account managers of organizations in the reader's
  reach. Neither MUST need permission to read administrator accounts.
- **FR-056** `[platform]` Account managers MUST be shown to whoever may open the organization list, or
  the order list as an order's salesperson, and reaches the organization. This is wider than today and MUST be named in the upgrade notes. (Q-12)
- **FR-057** `[platform]` A parent out of the reader's reach MUST NOT be named or identified, and its
  branch MUST NOT read as a root.
- **FR-058** `[platform]` A layout, a group default or a saved view MUST NOT widen what its reader sees,
  and a filter in a shared view MUST NOT tell its loader a name they could not otherwise read.
- **FR-059** `[platform]` A custom field carried from a quote to its order is the order's own value and
  is shown as such, also when the quote is hidden. The documentation of FR-028 MUST say so.

### Modules switched off (Constitution XVII)

Organizations, orders, catalogue, custom fields, administrators and roles cannot be switched off.

| Off | Effect |
| --- | --- |
| `quote_requests` | Its list, views and group-default action are gone. On orders, the source quote column is not offered or shown, and the search does not ask for quotes. |
| `projects` | Its list, views and group-default action are gone. |

- **FR-060** `[platform]` The table MUST hold. Stored layouts and group defaults MUST survive, and work
  again when the module is back. Each slice that adds a
  route of such a module or a call into one MUST ship the off-state test.

### Language, API and documentation

- **FR-061** `[platform]` Every new string MUST ship in English and Polish. New list parameters and
  fields MUST be in the published contracts and additive.
- **FR-062** `[platform]` The module pages MUST describe layouts, group defaults, the column option, and
  what *salesperson* and *net amount* mean on each list.

### Key Entities

- **Own layout**: administrator, list, ordered column ids. One per administrator and list. Platform-wide,
  not organization data.
- **Group default**: staff group, list, ordered column ids. One per group and list. Goes with the group.
- **Custom field definition**: gains the list-column option.
- **Saved view**: gains organizations as a list, and a sign that its column order is meant.

## Success Criteria *(mandatory)*

- **SC-001** On all four lists, a layout changed in one browser is the layout in another after sign-in,
  with no save step.
- **SC-002** For two orders alike except for a hidden source quote, no answer of the order list differs
  in anything the quote causes: rows, total, counts, every sort, every page, CSV.
- **SC-003** After an upgrade with nothing configured, every list and every earlier saved view shows the
  same columns in the same order as before.
- **SC-004** A person using only a keyboard, and one on a 360 px wide screen, can hide, add and move a
  column and restore the default on each list. The automated accessibility check reports no WCAG 2.2 AA violation.
- **SC-005** Showing account managers takes the same number of database reads for 10 rows as for 200.
- **SC-006** An operator makes a custom field a column on each of the four lists with no code,
  deployment or restart.
- **SC-007** A search for three products returns exactly the visible quotes holding all three.

## Assumptions

- One layout per list serves all screen sizes.
- An own layout is private: nobody else sees or edits it.
- The order screen's source quote section stays as it is.
- Product search returns every matching quote the reader may see, also when a line's product is outside
  their product visibility: `specs/202-product-visibility-rules/` leaves lines already on a quote readable.
- Order counts today read every matching order. The plan must not add a read per order there.

## Dependencies and parallel work

Spec 223-project-value-and-parties is not on `master` yet; it is cited by the directory it will have. Of
225-quote-decline-reasons only a part is.

| Work | Touches | Consequence |
| --- | --- | --- |
| PR #3828 (merged) | Organization list answer: `parentOutOfReach` | Slice 8 no longer waits. A branch marker reads both `parentId` and `parentOutOfReach` |
| Issue #3659 | Quote list screen, service, contract | Slice 9 waits |
| `specs/225-quote-decline-reasons/`, its filter PR | Quote list screen, service, contract | Slice 9 waits |
| `specs/208-quote-line-editing/`, its screens PR | Quote screens and shared kit components | Slice 9 follows it. Its branch does not change the list screen today; check again before slice 9 |
| `specs/223-project-value-and-parties/`, its computed-value PR | Project list screen, contract | Slice 11 waits |
| `specs/223-project-value-and-parties/`, its web-address PR | Custom field kinds | The link of FR-031 waits; slice 7 does not |
| Spec 228, row selection and bulk actions (not published yet) | The same lists | Cites FR-008. Whichever merges second rebases |
| `specs/226-department-tasks/`, its staff-group PR | Staff groups and their read port, in `admin_users` | Slice 4 waits, and no other slice does. That PR itself waits for an answer on what a department is |

## Out of scope

- Who may see which record. This feature applies the existing rules and changes none.
- Row selection and bulk actions.
- Building staff groups, and layouts per role.
- Writing to an external system, and any integration that fills a field or a reference.
- Column widths, pinned columns, grouping, and a layout for any other list.
- Sorting or filtering by a new column not named above; new columns in the CSV export; global search.
- Storing a salesperson on an order.

## Delivery slices

Each can ship alone, in one small pull request or a few; `plan.md` splits them (1a, 1b and so on). *Kit* is what it changes in the shared Admin UI kit.

| # | Slice | Needs | Main files | Kit | Migration / contract |
| --- | --- | --- | --- | --- | --- |
| 1 | Shared layout and own layout, on organizations with address, city, tax ID | none | `admin-preferences.ts`, `admin_users` preference service, `OrganizationsList.tsx` | New layout control, from the reorder and dialog primitives | No migration. New preference |
| 2 | Orders: layout, net amount with its filter, external reference | 1 | `OrdersList.tsx`, `order-list-service.ts`, `orders.ts` | `SavedViewsControl`: clearing a view; amount-range filter | No migration. New parameters and row fields |
| 3 | Orders: source quote number, column and search | 2 | `order-list-service.ts`, quote read port | none | No migration. New port that finds visible quotes by a part of the number |
| 4 | Group defaults and their permission, on every list that has the layout by then. **Deferred** | 1, Q-16, the staff-group PR of `226-department-tasks` | `admin_users` (the plan decides), layout control | Layout control: *Set as group default* | New table. New routes and permission |
| 5 | Account managers on organizations; salesperson column and filter on orders | 1, 2 | Organization list route, assignment service and port, both list screens | Account managers cell; salesperson filter | No migration. New port answer, parameter and row fields |
| 6 | Saved views on organizations; kept column order there and on orders | 1, 2 | `saved-list-views.ts`, new entity and routes in `organizations`, order views | `SavedViewsControl`: kept order | New table; order sign on order views and in the view contract |
| 7 | Custom fields as columns, on organizations and orders | 1, 2 | `custom_fields` definitions and form, `custom-fields.ts`, both list screens | Cell for a custom-field value | New definition column. New option, port answer and row field |
| 8 | Organizations: head office/branch marker | 1 | Organization list route, `OrganizationsList.tsx` | none | No migration. New row fields |
| 9 | Quotes: layout, created, salesperson, filters, sort, custom-field columns | 2, 5, 6, 7, #3659, the filter PR of `225-quote-decline-reasons` | `RfqList.tsx`, `rfq-admin-service.ts`, `quote-requests.ts` | none | Order sign on quote views; indexes if measured. New parameters and row fields |
| 10 | Quotes: product search | 9 | `rfq-admin-service.ts`, catalogue read port | none | Index if measured. New port that finds products and variants by a fragment |
| 11 | Projects: layout, title as a link, custom-field columns | 6, 7, the computed-value PR of `223-project-value-and-parties` | `ProjectsList.tsx`, `projects.ts` | none | Columns and order sign on project views. New row field |

Slices 3 and 5 to 8 are independent of each other. Those that change the same list screen merge one at a time.
The shared control is **not** piloted on the quote list, where two other changes are under way. Slice 4
keeps its number and is built last or whenever staff groups are on `master`: nothing waits for it. Slice 3 needs a security review of its own.

## Clarifications

### Session 2026-12-30 (owner)

- Q-1 to Q-4 and Q-6 to Q-15: **as recommended** in the table below. In short: Q-1 A, Q-2 A, Q-3 A,
  Q-4 A, Q-6 A, Q-7 A, Q-8 A, Q-9 A, Q-10 A, Q-11 A, Q-12 B, Q-13 A, Q-14 *City* A and *Group* A
  (no group column now), Q-15 A.
- The delivery slices and their order: accepted. Slice 4 was moved out of the way by the answer to Q-5.
- Q-5: **B**, against the recommendation. A "group" is a department, so defaults wait for the staff groups
  of `specs/226-department-tasks/`. No defaults per role are built.
- Q-16 follows from Q-5 and is **open**. It holds slice 4 only.

## Clarify questions

Ordered by impact, kept for the reasons. The answers are in § *Clarifications*.

| # | Question | Options | Recommended, and why | Affects |
| --- | --- | --- | --- | --- |
| Q-1 | Is a layout remembered by itself, or saved on request? | **A** by itself. **B** a *Save layout* button. **C** saved views only | **A**. "Still there tomorrow" without a step to forget; *Restore default* undoes a mistake | FR-003, FR-011, FR-014 |
| Q-2 | Who is the salesperson of an order? Only who placed it on the customer's behalf is stored | **A** the organization's account managers, now. **B** the source quote's assignee. **C** who placed it on behalf. **D** a new stored field, in its own spec | **A**. Works for every order and tells nothing about a quote. B leaks a hidden quote or must stay empty, and orders without a quote have none. C is empty for the customer's own orders. Cost of A: past orders follow a change of manager | FR-041, FR-043, FR-055 |
| Q-3 | Who is the salesperson of a quote? Whoever approves, revises or cancels it becomes its assignee | **A** the assignee, else empty. **B** the assignee, else the creator. **C** always the creator. **D** the organization's account managers, as on orders | **A**. It is the person the platform already holds responsible. B rarely differs: an operator's new quote is assigned to its creator. If "the last person who acted" is not what sales means, choose D | FR-035, FR-036, FR-055 |
| Q-4 | What does an order show when its source quote is hidden from the reader? | **A** nothing, as if there were none, also for a reader who may not read quotes at all. **B** "From a quote you cannot see". **C** the number, without a link. | **A**. It is what the order's own screen does. B says the quote exists and C names it; both break the owner's constraint. | FR-051 to FR-054 |
| Q-5 | Is a "group" of administrators a role? | **A** yes. **B** wait for staff groups (spec 226). **C** both now | **A**. Everybody has exactly one role, so there is never a conflict. Group defaults can be added later | FR-018, FR-023 |
| Q-6 | What does a group default hold? | **A** columns and order. **B** also sort. **C** also filters | **A**. A preset filter hides records from people who did not set it. A shared saved view covers B and C | FR-010, FR-019 |
| Q-7 | Who may set group defaults? | **A** holders of a new permission, for any group. **B** the same, only for their own groups. **C** whoever may manage roles | **A**. A manager gets it without the right to change permissions, and a layout grants no access | FR-020 |
| Q-8 | Where does a quote's subject live? | **A** a custom field, shown as a column. **B** a core field on every quote | **A**. No code, and it can already be a list filter. Its filter finds a quote by a part of the subject. Limits: the main search box does not cover it, and it is not on the document by itself. If either is needed, B, in its own spec | FR-032, FR-044 |
| Q-9 | Which net amount does an order show? | **A** goods before the discount. **B** goods after the discount. **C** B plus delivery and surcharge | **A**. Stored on the order, and what a project counts it at, so the two lists agree. B matches what the customer pays for the goods, but must be summed over the lines or stored | FR-042, FR-043 |
| Q-10 | How does an amount range treat several currencies? | **A** the range is in one chosen currency. **B** it compares numbers whatever the currency. **C** it converts | **A**. B mixes 1000 of one currency with 1000 of another, as the gross order range does today. C needs a rate and a date nobody has defined | FR-037, FR-043 |
| Q-11 | Does product search take a whole code or a part? | **A** a part of a code or name. **B** whole codes only. **C** products picked from the catalogue | **A**. People remember parts, and the other searches work so. B needs no catalogue change but no name search either. C is precise, but needs catalogue access and cannot pick a deleted product | FR-038, FR-039 |
| Q-12 | Who sees account managers, and whose? Reading them today needs the right to assign them | **A** everybody who may open the list; managers assigned directly. **B** the same, and the head office's managers, marked as inherited, where a branch has none. **C** only holders of today's permission | **B**. The column is of little use if salespeople cannot see it, and a branch looked after through its head office would otherwise look unattended, on orders too. A is simpler and matches the organization's screen | FR-025, FR-041, FR-056 |
| Q-13 | How does a payment term from an external system get on the organization list? | **A** a read-only custom field an integration writes. **B** a core field | **A**. The term belongs to the other system, and core has no use for it. Empty until an integration runs | FR-032, FR-033 |
| Q-14 | Are the *City* and *Group* columns wanted? The requester has not confirmed either | City: **A** its own column, **B** only in the address. Group: **A** not now, **B** the platform's customer group, which also drives prices, **C** a custom field | City **A**: already in the answer. Group **A** until confirmed; then **B** if it means the pricing group, **C** if it is a sales label. B adds a requirement here | FR-024 |
| Q-15 | A column is changed while a saved view is applied. What happens to the change? | **A** it lasts until the view is cleared. **B** it becomes the own layout. **C** it is written to the view | **A**. The own layout is never changed by surprise, nor is a colleague's shared view | FR-014 |
| Q-16 | Somebody is in several groups that have a default for the same list. Which one applies? | **A** the operator puts the groups' defaults in order, the first match wins. **B** the default set last. **C** the person chooses once | **A**. The manager decides and can see why. With B, a change for one group moves the lists of another. C asks everybody a question they need not have | FR-063 |
