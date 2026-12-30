# Contract: ports, policy point, merge

## 1. `staffGroupReadPort` — PR 2, owner `admin_users`

Contract type in `packages/contracts/src/staff-groups.ts`, with the `Container name:` marker.

```ts
export interface StaffGroupRecord {
  id: string;
  /** Name per admin language; `en` is always there. */
  name: Record<string, string>;
  archived: boolean;
  /** `true` for a deleted group: it can be named in history and nothing else. */
  deleted: boolean;
}

/** Container name: `staffGroupReadPort`. Owner: `admin_users`. */
export interface StaffGroupReadPort {
  /** Groups by id, archived and deleted ones included; an unknown id is absent. */
  findByIds(ids: readonly string[]): Promise<StaffGroupRecord[]>;
  /** Active groups whose name contains `q` in any language, by name in `language`. */
  search(query: { q?: string; language: string; limit: number }): Promise<StaffGroupRecord[]>;
  /** The active administrators of each group. An archived group keeps its members; a deleted one has none. */
  memberIds(groupIds: readonly string[]): Promise<Map<string, string[]>>;
  /** The groups, archived ones included, an administrator is a member of; none for an inactive one. */
  groupIdsOf(adminUserId: string): Promise<string[]>;
}
```

- **No permission is checked.** The caller is the gate (FR-011). Membership shows nobody a record and grants nothing.
- **Owner off**: cannot happen, `admin_users` is not deactivatable.
- `tasks` binds it with `lazyPort`; `admin_users` is already in its `dependencies`.
- Interfaces a container binds may only grow. A lead, nesting or a write port would be new methods or a new port.

## 2. Policy point `admin_users.staffGroupDelete` — PR 3a

| Part | Value |
| --- | --- |
| Declared in | `packages/contracts/src/staff-groups.ts` with `definePolicyPoint`; owner's manifest `policyPoints` |
| Combiner | commutative: any participant that says `inUse` wins |
| Input | `{ staffGroupId }` |
| Verdict | `{ inUse: boolean }` |
| Default | `{ inUse: false }` |
| Failure | fails closed: the deletion is refused |
| Participant of `tasks` | id `open-offers`, reason code `offered_tasks`; true when a live offer names the group, drafts included |

The owner evaluates it inside the delete Command. A participant of a switched-off module is skipped. The answer says that
the group is in use, never by which task or how many.

## 3. Ports of `tasks`

| Port | Change |
| --- | --- |
| `taskCommandPort.create` | takes `CreateTaskBody`, so it accepts `offer`. The port checks no permission: the caller is the gate, also for the right to offer. Its doc comment says so. |
| `taskCommandPort.setAssignees`, `setStatus` | end an open offer, with the reasons `assigned` and `closed`. No new parameter. |
| `taskCommandPort.link` | accepts `kind: 'organization'`. |
| `taskReadPort` | unchanged. |

No method is added (research R16).

New or changed bindings in the `tasks` manifest:

| Edge | Kind | PR |
| --- | --- | --- |
| `organizations` (`organizationDetailsPort`) | `dependencies` | 1 |
| `admin_users` (`staffGroupReadPort`) | already in `dependencies` | 3a |

`crm`, `quote_requests`: existing `degrades-without` edges; their `whenAbsent` text gains "and their Organization is not
filled in".

## 4. Organization merge — PR 1

```ts
merge.participates: {
  host: 'organization',
  key: 'organization-task-links',
  phase: 'records',
  freeze: 'guarded',
  references: [{
    entity: 'TaskRecordLink', property: 'recordId',
    polymorphic: { discriminator: 'recordKind', value: 'organization' },
    disposition: 'union',
  }],
}
```

- Command `task.merge_reassign`, object type `organization`, in batches: insert the survivor's link with
  `on conflict do nothing`, delete the loser's. It is safe to repeat.
- The preview counts `TaskRecordLink.recordId`.
- `linkRecord` and the create path call `assertMergeWritable('organization', id)` before the insert.
- With Tasks off the platform defers the step and runs it when Tasks is back.
- Proved with `expectMergeParticipant` from `@endora-commerce/test-kit/merge`.

## 5. Bell — PR 3b

`adminNotificationRecordPort`, the existing `degrades-without` edge.

| Notice | To whom | How |
| --- | --- | --- |
| A task was offered to your group | each eligible member except the delegator | after commit, like today's assignment notice |
| Your offer was accepted | the delegator, unless they accepted or may not see the task | after commit |
| Declined by everyone | the delegator, else the creator, else nobody | `recordWithin`, in the transaction that claims it |

Each names the task by its number. Presence of the bell is decided first. With the bell off the claim is still taken, so a
bell switched on later does not bring old notices.

## 6. Contract changes an overlay may notice

| Change | PR | Who has to act |
| --- | --- | --- |
| `TASK_LINK_KINDS` gains `organization` | 1 | code with a full `switch` or `Record` over `TaskLinkKind` |
| `ADMIN_LIST_VIEW_MODES` gains `calendar` | 4b | code with a full `switch` or `Record` over `AdminListViewMode` |
| `ADMIN_PREFERENCE_KEYS` gains `calendarPeople`; `AdminPreferences` a required key | 5a | code and fakes that build the whole document |
| `TaskSummary.offer`, new detail fields, new query keys | 3a, 4b | nobody; optional where a consumer builds them |
| `tasks.task.assignees_changed.v1` is also emitted by an acceptance | 3a | nobody; same payload |
| New error codes | 2, 3a | nobody |
