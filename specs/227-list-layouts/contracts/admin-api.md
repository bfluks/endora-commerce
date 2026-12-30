# Contract: admin API

All changes are additive. Zod schemas in `packages/contracts/src/`; the routes named here exist unless marked **NEW**.
No new permission in the slices planned here. Money bounds are decimal text, `^\d{1,12}(\.\d{1,2})?$`.

## 1. Own layout (slice 1)

`GET` / `PATCH /api/v1/admin/me/preferences`: signed-in administrator, no permission, as today.

```ts
listLayouts: Record<AdminListId, string[]>          // read: {} when absent; a malformed entry is dropped
listLayouts?: Record<AdminListId, string[] | null>  // write: per list; null forgets it
```

- Column id: 1–80 characters, `^[A-Za-z0-9][A-Za-z0-9._-]*$`. 1–100 per layout, no duplicates. 128 lists. 32 KiB in all, after the merge.
- The server judges shape and size only. It never says whether a column exists.
- Over a bound: the validation error the sibling maps answer; nothing of the request is stored.
- The answer carries the merged document, as today.

## 2. Orders list

`GET /api/v1/admin/orders` and `GET /api/v1/admin/orders/export`, `orders:read`. New query parameters, the same on both:

| Parameter | Slice | Rule |
| --- | --- | --- |
| `netMin`, `netMax`, `netCurrency` | 2b | `subtotal` between the bounds, both included, in that currency. `400` when a bound has no currency or the range is reversed. A currency alone filters nothing |
| `salespersonId` (repeated) | 5b | uuid, at most 50; else `400`. Any of these administrators is an effective account manager of the order's organization |
| `salespersonUnassigned=true` | 5b | The organization has none. Together with ids: either |
| `q` | 3 | Also matches the number of the source quote, for quotes this reader may see. No new parameter and no sign in the answer |

New row fields, all optional in the schema and answered by `GET /api/v1/admin/orders` **only**. The service leaves them out unless that route asks (`adminColumns`, off by default): not in the CSV, the buyer's order history,
the customer panel's orders or `orderListPort`, whose `OrderListRow` is unchanged.

| Field | Slice | Value |
| --- | --- | --- |
| `netAmount: number` | 2b | `subtotal`. In the row's `currency` |
| `externalReferences: { system: string; reference: string }[]` | 2a | Only systems that gave a number, ordered by system |
| `sourceQuote: { id, businessId } \| null` | 3 | `null` for none **and** for hidden |
| `salespeople: AccountManagers` | 5b | see §3 |
| `customFieldValues: Record<string, unknown>` | 7b | Offered fields only, `custom_fields:read` only; else the key is absent. This keeps the row small and in step with the picker; it does not protect a value (FR-029) |

Counts, pagination and the CSV's columns keep their shape.

- **NEW** `GET /api/v1/admin/orders/salespeople` (5b), `orders:read`: `{ data: { id, name }[] }`, by name. Only administrators assigned to an
  organization in the reader's reach that is not deleted; a deactivated one is included. Registered before `/:id`.
- **NEW** `GET /api/v1/admin/orders/custom-field-columns` (7b), `orders:read` and `custom_fields:read`: `{ data: CustomFieldListColumn[] }`.

## 3. Organizations list

`GET /api/v1/admin/organizations`, `customers:read`. Address, city and tax ID are already in the answer.

```ts
accountManagers?: AccountManagers        // slice 5a
hierarchy?: {                            // slice 8
  role: 'branch' | 'head_office' | null;
  parent: { id: string; name: string } | null;   // null for a parent out of reach; parentOutOfReach stays the sign of it
}
type AccountManagers = { managers: { id: string; name: string }[]; inherited: boolean }
```

`inherited` never says from where. With no manager: `{ managers: [], inherited: false }`.

- **NEW** `GET /api/v1/admin/organizations/custom-field-columns` (7a), `customers:read` and `custom_fields:read`.
- **NEW** saved views (6a), `customers:read`, rules and errors of `specs/147-saved-views/`:
  `GET`, `POST /api/v1/admin/organizations/list-views`; `PATCH`, `DELETE /api/v1/admin/organizations/list-views/:id`.
  A taken name: `409 ORGANIZATION_SAVED_VIEW_NAME_TAKEN`. Registered so that `list-views` is never read as an organization id.
  Stored filters: `status`, `q`, `customFields`. No sort: the list has none.

## 4. Saved views

`savedListViewColumnsSchema`: up to 100 ids of 80 characters (2a). Create, update and answer schemas of organizations (6a), orders (6b),
quote requests (9a) and projects (11a) gain `columnsOrdered?: boolean`.

| Request | Stored |
| --- | --- |
| Create without the mark | `false` |
| Update with `visibleColumns`, no mark | `false` |
| Update without `visibleColumns` | unchanged |

Projects also gain `visibleColumns` (11a), which their views do not have today.

## 5. Quote requests list (slices 9, 10)

`GET /api/v1/admin/quote-requests`, `rfqs:read` or `rfqs:handle`. Written against the contract that exists when slice 9 starts.

| Parameter | Slice | Rule |
| --- | --- | --- |
| `sort=createdAt:asc\|desc` | 9a | Ties by id |
| `assigneeId` (repeated), `assigneeUnassigned=true` | 9b | uuid, at most 50; else `400`. As the order parameters, over the assignee |
| `createdFrom`, `createdTo` | 9b | `YYYY-MM-DD`, both days included, reporting time zone. Reversed: `400` |
| `amountMin`, `amountMax` | 9b | The amount the row shows, bounds included. Needs `currency`, the existing filter: else `400`. Reversed: `400`. No amount never matches |
| `product` (repeated, 3) | 10 | 1–100 characters each. Every term on some line. A fourth: `400` |

New row fields: `assignee: { id, name } | null` (9a), `customFieldValues` (9c). `createdAt` is already there.

- **NEW** `GET /api/v1/admin/quote-requests/assignees` (9b): `rfqs:read` or `rfqs:handle`, else `403`: `{ data: { id, name }[] }`, the assignees of quotes within the reader's reach **and** `quote_requests.visibility`,
  deactivated ones included. Registered before `/:id`.
- **NEW** `GET /api/v1/admin/quote-requests/custom-field-columns` (9c), the list's permission and `custom_fields:read`.

## 6. Projects list (slice 11)

`customFieldValues` on the list's rows only (11b); **NEW** `GET /api/v1/admin/projects/custom-field-columns`, the list's permission and
`custom_fields:read`. `ProjectSummarySchema` is used by other answers too: the field is optional and only the list fills it.

## 7. Custom-field definitions (slice 7a)

`listColumn: boolean` on the definition's answer; optional on create and update, `false` when left out of a create. Refused with the
module's validation error and reason `list_column_unsupported` for a record type without the option or a `page_builder` field.
The answer that describes record types gains `listColumn: boolean`.

```ts
type CustomFieldListColumn = {
  key: string; valueType: CustomFieldValueType; label: Record<string, string>; labelDefault: string; options: CustomFieldOptionDto[];
}
```
The shape of `CustomFieldListFilterField`, so the kit names both in one way.
