# Data model: feature 226

**Input**: `spec.md`, `research.md`. Every migration is made with
`pnpm --filter backend run migration:new -- --module <id> --name <slug>`, then `composer:generate`; the regenerated
`backend/src/db/migrations-registry.generated.ts` is committed. No order is written by hand.

Column names are the database's. Moments are `timestamptz`.

## 1. Links to an Organization — PR 1

No new column. Table `task_record_links`:

| Change | Detail |
| --- | --- |
| Check `task_record_links_record_kind_check` | gains `'organization'`; drop, add `not valid`, then `validate` |
| Unique `(task_id, record_kind, record_id)` | unchanged; it is what makes the merge leave no doubles |
| Index `(record_kind, record_id)` | unchanged; it serves the tab, its count and the merge |
| Entity comment `merge-participation: no-host-reference` | removed; the manifest declares the participation (`contracts/ports.md` §4) |

`down()` deletes the links of kind `organization` and restores the old check. The migration's comment says so.

## 2. Staff groups — PR 2, module `admin_users`

Both entities are `@GlobalEntity()`, as `admin_users` is. They hold no tenant data.

### `admin_staff_groups`

| Column | Type | Rule |
| --- | --- | --- |
| `id` | uuid | primary key |
| `name` | jsonb | map language → text, 1–80 characters each; `en` required |
| `description` | text null | up to 500 characters |
| `archived_at` | timestamptz null | set: archived |
| `deleted_at` | timestamptz null | set: deleted; the row stays for history |
| `created_at`, `updated_at` | timestamptz | |

### `admin_staff_group_members`

| Column | Type | Rule |
| --- | --- | --- |
| `staff_group_id` | uuid | references `admin_staff_groups`, `on delete cascade` |
| `admin_user_id` | uuid | references `admin_users`, `on delete cascade` |
| `added_at` | timestamptz | |

Primary key `(staff_group_id, admin_user_id)`; index `(admin_user_id)` for "which groups am I in".

- A **member** is a row whose administrator is active and not deleted. The row of a deactivated person stays, so they
  count again when reactivated (US2 scenario 6).
- At most 200 rows per group. This is a bound against abuse, not a product limit.
- States: active ⇄ archived; active or archived → deleted (final).

**Audit**: `staff_group.create`, `.update`, `.members_change`, `.archive`, `.restore`, `.delete`; object type
`staff_group`. States hold the name, the description, the flag and member ids. The record is platform-global, so its
text may be stored (`specs/conventions/audit-state.md`).

## 3. Offers — PR 3a, module `tasks`

Both entities are `@RuleScoped()`. Each file that reads them is listed in `TASK_ACCESS_READERS` with its reason.

### `task_offers`

| Column | Type | Rule |
| --- | --- | --- |
| `id` | uuid | primary key |
| `task_id` | uuid | references `tasks`, `on delete cascade` |
| `staff_group_id` | uuid | by value; no foreign key across modules |
| `offered_by_admin_user_id` | uuid | the delegator |
| `offered_at` | timestamptz | |
| `announced_at` | timestamptz null | null while the task is a draft; set at offer or at publication |
| `exhausted_at` | timestamptz null | set: *Declined by everyone* |
| `exhausted_notified_at` | timestamptz null | the claim of the one notice; never cleared |
| `checked_at` | timestamptz null | when the sweep last looked at the offer |
| `ended_at` | timestamptz null | |
| `end_reason` | varchar(16) null | `accepted`, `withdrawn`, `assigned`, `closed`, `replaced`, `group_deleted` |
| `ended_by_admin_user_id` | uuid null | who ended it; the taker for `accepted`; null for the system |

| Constraint or index | Purpose |
| --- | --- |
| unique `(task_id) where ended_at is null` | at most one open offer per task |
| check: `ended_at` and `end_reason` are both null or both set | |
| index `(staff_group_id) where ended_at is null` | *My tasks*, the group filter, the group row, the delete check |
| index `(checked_at nulls first) where ended_at is null` | the sweep: all open offers, drafts and dead ones too |
| index `(task_id, offered_at desc)` | the last offer on the task's screen, history |

### `task_offer_answers`

| Column | Type | Rule |
| --- | --- | --- |
| `offer_id` | uuid | references `task_offers`, `on delete cascade` |
| `admin_user_id` | uuid | |
| `answer` | varchar(16) | `declined`, `accepted` |
| `answered_at` | timestamptz | |

Primary key `(offer_id, admin_user_id)`. A decline followed by an accept updates the row.

### Live offer

One function, `liveOfferSql(alias, deletedGroupIds)`, in `services/task-offer-visibility.ts`:

```text
ended_at is null
and no row in task_assignees for the task
and the task's status is open
and staff_group_id is not among the deleted groups that open offers name
```

The deleted groups come from the port: the distinct groups of open offers (tens of ids), asked in one call.

An open offer that is not live is **dead**: the next offer Command or the sweep ends it (research R4).

### States

```text
(none) --offer--> open --accept--> ended: accepted
                   |---withdraw--> ended: withdrawn
                   |---assign----> ended: assigned
                   |---close-----> ended: closed
                   |---offer again-> ended: replaced, and a new open offer
                   |---group deleted (sweep, or the next offer)-> ended: group_deleted
open: exhausted_at null <-> set, as members decline, leave or join
```

**Audit** (object type `task`, so it is in the task's history): `tasks.task.offer`, `.offer_withdraw`, `.offer_accept`,
`.offer_decline`, `.offer_end` (written inside the Command that ended it, or by the sweep). States hold ids and codes:
the offer, the group, the person, the reason. New keys join `TASKS_AUDIT_KEYS`. Setting and clearing the exhausted flag
is bookkeeping and runs with `skipAudit`.

### Setting — PR 3b

`tasks.accept_status`: string, default `''`; read `tasks:read`, write `tasks:configure`. A value that is not an open
status of the workflow has no effect; the settings answer says which of the two is wrong.

## 4. Calendar — PR 4b, 5a, 5b

| Change | Detail |
| --- | --- |
| Index on `tasks` | `(due_on) where due_on is not null` (PR 4b) |
| `ADMIN_LIST_VIEW_MODES` | gains `calendar` (PR 4b); no migration |
| Preference `calendarPeople` | map: list id → `{ people: uuid[] ≤ 50 }` (PR 5a), plus `staffGroupId: uuid \| null` (PR 5b); at most 128 lists; `null` forgets a list |

The preferences are one JSON document per administrator in `admin_user_preferences`. A document without the key reads as
`{}`, so FR-058 needs no migration.

## 5. Field rule — PR 6 (blocked on Q1)

`custom_field_definitions.show_when` jsonb null: `{ "fieldKey": text, "values": text[] }`. Null means always shown, which
is today's behaviour. The existing `required` means "required while shown".
