# Contract: ports between modules

Four new ports in `packages/contracts/src/`; no existing port changes. Each is a port of its own, so no fake or overlay that
implements an existing one breaks (research R4). They bind to their module's container and are gated as `providePort` gates.

The shared type lives in a file of its own, `packages/contracts/src/id-condition.ts`, exported from the package root. PR 3 or 5a creates it, whichever is first; the other uses it.

```ts
/** A SQL sub-select of ids and its bindings. Wrap it in a fresh raw fragment for every statement. */
export interface IdCondition { readonly sql: string; readonly params: readonly unknown[] }
```

## `quoteRequestSourceLookupPort`: owner `quote_requests`, slice 3

```ts
export interface QuoteRequestSourceLookupPort {
  /** Ids of the quotes the ambient administrator may see whose number contains `fragment`; null = none can match. */
  numberCondition(fragment: string): Promise<IdCondition | null>;
  /** Of `quoteIds`, those the ambient administrator may see. */
  numbersOf(quoteIds: readonly string[]): Promise<ReadonlyArray<{ id: string; businessId: string }>>;
}
```

| Ambient caller | Answer |
| --- | --- |
| Administrator with `rfqs:read` or `rfqs:handle` | Reach **and** `quote_requests.visibility` |
| Administrator with neither | `null` / `[]` |
| Customer, API key, system | `null` / `[]` |
| System scope acting for an administrator (`withSystemScopeActingFor`) | `null` / `[]`: it is not an administrator's request |
| No context, an unresolved scope, or a setting or permission read fails | Throws |

`orders` declares it in its manifest as `degrades-without`, beside `quoteRequestReadPort`. With the module absent it is not asked: no column, and the
search does not look at quotes. Orders never logs the fragment together with a result.

## `organizationAccountManagersPort`: owner `organizations`, slice 5

```ts
export interface OrganizationAccountManagersPort {
  /** Effective managers of each organization in reach. An id out of reach is absent from the map. */
  managersOf(organizationIds: readonly string[]): Promise<ReadonlyMap<string, AccountManagers>>;
  /** Ids of organizations in reach with one of these effective managers, or, with `unassigned`, with none; null = this caller can match none. */
  condition(filter: { adminUserIds: readonly string[]; unassigned: boolean }): Promise<IdCondition | null>;
  /** Administrators assigned to an organization in reach, by name. */
  options(): Promise<ReadonlyArray<{ id: string; name: string }>>;
}
```

*Effective*: those assigned to the organization, else to the nearest one above it that has any **and** is in the ambient reach.
A deleted organization has no entry in the map, so its cell is empty; the condition matches it as *unassigned* and by no manager; it is skipped by the walk and brings nobody into `options()`. A deactivated administrator is named and offered.

Only for an administrator's request. A customer, an API key and the system, also when it acts for an administrator, get an empty map, `null` and `[]`. No context or an unresolved scope throws.

`organizations` cannot be switched off.

## `customFieldListColumnPort`: owner `custom_fields`, slice 7

```ts
export interface CustomFieldListColumnPort {
  /** Served definitions with the option on and an admin access other than `hidden`; [] when the type offers none. */
  offered(entityType: SupportedEntityType): Promise<CustomFieldListColumn[]>;
}
```

It answers definitions, not values. The route asks for `custom_fields:read`. `custom_fields` cannot be switched off.

## `catalogProductFragmentPort`: owner `catalog`, slice 10

```ts
export interface CatalogProductFragmentPort {
  /** Two separate id sets. A variant's code is only ever in `variants`. */
  conditions(fragment: string): Promise<{ products: IdCondition; variants: IdCondition }>;
}
```

Any case, taken literally. Deleted rows included. **Not** narrowed by product visibility: only for matching lines of a record the
reader may already see, never for listing products. `catalog` cannot be switched off.

## Rules for every `IdCondition`

1. Text and ids are bound, never spliced. `%`, `_` and `\` are literal.
2. The owner writes the SQL over its own tables; the consumer only places it in `in (…)`.
3. Every column inside the sub-select is qualified with its table or alias, so none can bind to the consumer's query.
4. `null` depends on the reader alone, never on data: a text nothing matches still gives a condition. A consumer reads `null` as *no row matches*: a filter then answers an empty list, never an unfiltered one, and one alternative of a text search drops out while the others stay.
5. It is made for one request and its reader. It is never cached, logged with its bindings or put in a job.
