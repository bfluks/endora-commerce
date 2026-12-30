# Contract: ports between modules

Four new ports in `packages/contracts/src/`; no existing port changes. Each is a port of its own, so no fake or overlay that
implements an existing one breaks (research R4). They bind to their module's container and are gated as `providePort` gates.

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
| Customer, API key without an administrator, system | `null` / `[]` |
| No context, scope unresolved, or a setting or permission read fails | Throws |

`orders` declares it in its manifest as `degrades-without`, beside `quoteRequestReadPort`. With the module absent it is not asked: no column, and the
search does not look at quotes. Orders never logs the fragment together with a result.

## `organizationAccountManagersPort`: owner `organizations`, slice 5

```ts
export interface OrganizationAccountManagersPort {
  /** Effective managers of each organization in reach. An id out of reach is absent from the map. */
  managersOf(organizationIds: readonly string[]): Promise<ReadonlyMap<string, AccountManagers>>;
  /** Ids of organizations in reach with one of these effective managers, or, with `unassigned`, with none. */
  condition(filter: { adminUserIds: readonly string[]; unassigned: boolean }): Promise<IdCondition>;
  /** Administrators assigned to an organization in reach, by name. */
  options(): Promise<ReadonlyArray<{ id: string; name: string }>>;
}
```

*Effective*: those assigned to the organization, else to the nearest one above it that has any **and** is in the ambient reach.
`organizations` cannot be switched off.

## `customFieldListColumnPort`: owner `custom_fields`, slice 7

```ts
export interface CustomFieldListColumnPort {
  /** Served definitions with the option on and an admin access other than `hidden`; [] when the type offers none. */
  offered(entityType: SupportedEntityType): Promise<CustomFieldListColumn[]>;
}
```

It answers definitions, not values, and checks no permission: the route does. `custom_fields` cannot be switched off.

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
3. It is made for one request and its reader. It is never cached, logged with its bindings or put in a job.
