# Admin API changes: 223

Base `/api/v1/admin`. Every change is additive (FR-050). Shapes are Zod schemas in
`packages/contracts/src/projects.ts` and `custom-fields.ts`, written before the code that uses them.
Fields marked *setting on* are absent while `projects.automatic_values` is off.

## 1. Web address mark (PR-1)

`customFieldDefinitionSchema` gains `webAddress: boolean`. Create and update accept it as optional; on
update it has no default.

| Request | Answer |
| --- | --- |
| Create or update with `webAddress: true` on a type other than `text` | `400 VALIDATION_FAILED`, path `webAddress` |
| Update that changes the type away from `text` | the mark becomes `false` |
| A record write that changes a marked field to something that is not an address | the host's existing `CUSTOM_FIELD_VALUE_INVALID` answer; the entry names the field, code `wrong_type` |
| A record write that leaves an old non-address value alone, or sends it unchanged | accepted |

New exports: `webAddressHref(value: unknown): string | null` and `WEB_ADDRESS_MAX = 2048`.

## 2. Organization roles (PR-3)

`GET /projects/organization-roles?active=true` (`projects:read`), and `POST`, `PATCH /:id`,
`POST /:id/archive`, `POST /:id/restore`, `DELETE /:id` (`projects:configure`): the bodies, answers and
refusals of `/projects/roles`.

| Schema | Added |
| --- | --- |
| `ProjectSummarySchema.organizations[]` | `role?: { id, name, archived } \| null` |
| `CreateProjectBodySchema`, `SetProjectOrganizationsBodySchema` | `roles?: { organizationId, roleId \| null }[]`, each Organization once and each named in `organizationIds` (`400 VALIDATION_FAILED`) |

`roles` absent, or an Organization absent from it: a staying Organization keeps its role, a new one has none.

`422 PROJECT_ORGANIZATION_ROLE_INVALID`: the role is unknown, or archived and not already held by that
Organization on that project. Existing refusals are unchanged (`PROJECT_ORGANIZATION_OUT_OF_SCOPE`,
`PROJECT_ORGANIZATION_IN_USE`, `PROJECT_CHANGED`).

## 3. Value (PR-4)

`value` keeps its shape and becomes the **value in effect for the reader**.

```ts
// ProjectSummarySchema — setting on
valueBasis?: {
  origin: 'manual' | 'computed';
  source: 'orders' | 'quote' | null;                    // computed only
  agreement: 'agreed' | 'partial' | 'none' | null;      // source 'quote' and readable
  unavailable: boolean;                                 // true ⇒ value is null
};

// ProjectDetailSchema — setting on
valueDetail?: {
  manual: ProjectValue | null;
  computed: {
    value: ProjectValue | null;
    source: 'orders' | 'quote' | null;
    agreement: 'agreed' | 'partial' | 'none' | null;
    unavailable: boolean;
    leftOut: { recordId: string; number: string; amount: string; currency: string }[];
  };
};

// ProjectLinkSchema — setting on, link readable
counted?: ProjectValue;      // it counts, at this net amount
leftOutForCurrency?: true;
```

The three small sets are exported with the `@extensible unknown values: …` marker from their first
release.

- `valueDetail` is computed live, in the **caller's** scope, only from kinds the caller may read. If the
  owner does not answer one of the linked records of those kinds to the caller, the stored figure is shown
  instead, still under the access rule, and nothing is marked. Otherwise a live figure that differs from the
  stored one marks the project due. So a narrower reader never sees a low sum and never causes a write.
- A caller who may read orders but not quotes gets a live figure while an order counts. If the value comes
  from a quote it is unavailable, and vice versa. A caller without `orders:read` cannot tell live which tier
  applies, so the stored source decides.
- `unavailable`: the reader may not read that kind of record, or the source is a quote while Quote
  Requests is off. Then `value` is `null`, `agreement` is `null` and `leftOut` is empty.
- `valueDetail.manual` is a labelled field of its own and is never put in place of an unavailable value.
- `sort=value`: unavailable and empty values come last in both directions.
- Analytics envelope: `excluded.valueUnavailable?: number`, beside `noValue`, in the money figures.
- A merged (archived) project has no computed value.

## 4. Override (PR-6)

`CreateProjectBodySchema` and `UpdateProjectBodySchema` gain `valueOverride?: boolean`.

| Setting | Request | Project | Result |
| --- | --- | --- | --- |
| on | `value` only | automatic | kept, not in effect |
| on | `value` only | overridden | in effect |
| on | `valueOverride: true`, amount given or stored | any | overridden |
| on | `valueOverride: true`, no amount | any | `422 PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT` |
| on | `valueOverride: false` | overridden | automatic, amount kept |
| any | `value: null` | overridden | automatic, no manual value |
| off | `valueOverride` named | any | `422 PROJECT_AUTOMATIC_VALUES_OFF` |

Guarded by `version`, as every other field of the project. The merge preview's value field gains
`inEffect?: boolean`.

## 5. Close reasons (PR-5)

`/projects/win-reasons`: the same six routes as `/projects/loss-reasons`.

| Body | Accepts |
| --- | --- |
| lost | `lossReasonId?`, `lossReasonIds?` (1 – 50, each once), `comment?`. Both given: the two are united |
| completed | `winReasonIds?` (up to 50, each once) |

| Request | Answer |
| --- | --- |
| lost, neither key | `400 VALIDATION_FAILED` at `lossReasonId`, as today |
| lost, an unknown or archived reason | `422 PROJECT_LOSS_REASON_INVALID`, as today |
| completed, none named, an active win reason exists | `422 PROJECT_WIN_REASON_REQUIRED` |
| completed, an unknown or archived win reason | `422 PROJECT_WIN_REASON_INVALID` |

A refused close leaves the project open and writes nothing. `ProjectDetailSchema` gains
`lossReasons?: { id, name }[]` and `winReasons?: { id, name }[]` in list order; `lossReason` is the first
of `lossReasons`. `losses.byReason` counts a project once under each reason; `share` is of all lost
projects, so shares may add up to more than 1.

## 6. New error codes

`PROJECT_ORGANIZATION_ROLE_INVALID`, `PROJECT_AUTOMATIC_VALUES_OFF`,
`PROJECT_VALUE_OVERRIDE_NEEDS_AMOUNT`, `PROJECT_WIN_REASON_REQUIRED`, `PROJECT_WIN_REASON_INVALID`. Each
joins `PROJECTS_ERROR_CODES`, the platform's `ERROR_CODES`, the manifest and both bundles in the change
that first raises it.

## 7. Permissions

None new (FR-048). Dictionary writes: `projects:configure`. Roles, override and closing:
`projects:write`. The setting: `settings:write`.
