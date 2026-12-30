# Data model: List layouts

Migrations are made with `pnpm --filter backend run migration:new -- --module <id> --name <slug>`, then `composer:generate`; the generated
registry is committed. None has a cross-module foreign key.

| PR | Module | Change | Name |
| --- | --- | --- | --- |
| 6a | `organizations` | New table | `organization_list_saved_views` |
| 6b | `orders` | New column | `order_list_saved_views_columns_ordered` |
| 7a | `custom_fields` | New column | `definition_list_column` |
| 9a | `quote_requests` | New column | `quote_request_list_saved_views_columns_ordered` |
| 11a | `projects` | Two new columns | `project_list_saved_views_columns` |
| any | as measured | Index, only after research R8 | — |

All other pull requests have no migration.

## 1. Own layout (1a, no migration)

`admin_user_preferences`, one row per administrator with `preference_key = 'listLayouts'`:

```json
{ "organizations": ["name", "city", "cf.region", "status"], "orders": ["order", "total"] }
```

| Rule | Value |
| --- | --- |
| Layout | 1–100 distinct ids, each 1–80 characters. Order is the meaning |
| Map | At most 128 lists, 32 KiB after the merge |
| Forget | `null` for the list removes its entry |
| Read | A malformed entry is dropped, the others are kept |
| Lifetime | Goes with the administrator, as the other preferences |

Platform-wide, not organization data (Constitution XI: it concerns the administrator only). Not audited (FR-012).

An older backend reads the row as an unknown key and ignores it, so a rollback is safe. The value returns with the next upgrade.

## 2. Saved views of organizations (6a)

`organization_list_saved_views`, entity `OrganizationListSavedView`, `@GlobalEntity` as the other lists' views:

| Column | Type | |
| --- | --- | --- |
| `id` | uuid | primary key |
| `owner_admin_user_id` | uuid not null | no foreign key, as the other view tables |
| `name` | varchar(160) not null | stored trimmed |
| `shared` | boolean not null default false | |
| `filters` | jsonb not null default `{}` | check: at most 8192 bytes |
| `visible_columns` | jsonb null | `null` = names no columns |
| `columns_ordered` | boolean not null default false | |
| `created_at`, `updated_at` | timestamptz not null | |

Unique index `organization_list_saved_views_owner_name_key_uq` on `(owner_admin_user_id, lower(name))`. No `sort`: the list has none.

## 3. The order mark (6b, 9a, 11a)

`columns_ordered boolean not null default false` on `order_list_saved_views`, `quote_request_list_saved_views`, `project_list_saved_views`. Adding a
column with a constant default does not rewrite the table. Rows of before read `false` and draw in the built-in order (SC-003).

`project_list_saved_views` has no `visible_columns` today, so 11a adds it too: `visible_columns jsonb null`. Earlier project views name no
columns and leave the reader's layout in place.

`down()` drops the columns. Views keep their other fields.

## 4. Custom-field definition (7a)

`custom_field_definitions.list_column boolean not null default false`. Independent of `list_filter`. The table name is taken from the entity when
the migration is written, as `20261019T103522_custom_fields_definition_list_filter.ts` did.

Part of the definition Commands' audit state and of the undo, beside `list_filter`. A definition import or export that carries `list_filter` carries this too.

## 5. Read, not stored

| Value | From |
| --- | --- |
| Net amount of an order | `orders.subtotal` |
| External references | `order_external_references` with a `reference` |
| Source quote | `orders.source_quote_request_id`, then the owner's answer |
| Salesperson of an order, managers | `organization_sales_rep_assignments` over `organizations.path`, inside reach, at reading time |
| Branch, head office | `organizations.parent_id`, children in reach |
| Salesperson of a quote | `quote_requests.assigned_admin_user_id` |
| Amount of a quote | the sum of its lines, `null` when none has a price |

## 6. Later: group defaults

Slice 4 brings its own table. Nothing is prepared for it here.
