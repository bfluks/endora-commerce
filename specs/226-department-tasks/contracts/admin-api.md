# Contract: admin API

All shapes are declared first in `packages/contracts/src`. All paths start with `/api/v1/admin`. Refusals carry a code
and, where listed, a `reason` token; screens translate both and never show the server's sentence.

## 1. Organization link — PR 1 (`tasks.ts`)

| Item | Change |
| --- | --- |
| `TASK_LINK_KINDS` | gains `organization` |
| `POST /tasks`, `POST /tasks/:id/links` | accept `{ kind: 'organization', id }`; `422 TASK_LINK_INVALID` when it is missing, deleted, merged away, out of reach or not readable: one answer for all; `422 TASK_LINK_INVALID` with a message naming the limit for a link past `TASK_LINKS_MAX`; `409 RECORD_MERGE_IN_PROGRESS` when the Organization is the loser of a merge that is running, and nothing is written |
| `GET /tasks`, `/tasks/mine`, `/tasks/board`, `/tasks/count` | `linkedKind=organization&linkedId=` |
| `GET /tasks/lookups/records` | `kind=organization` by `q` or `id`; an option may carry `personal: true`; at most 20 |
| the same, one record by `id` with `kind` order, quote request or opportunity | the option may carry `organization: { id, label, personal }`, only when the caller may read it |

The filter asks nothing about the Organization: a reader who guesses an id sees only tasks they may see anyway. The name
of the filter's Organization comes from the lookup, which does ask.

## 2. Staff groups — PR 2 (`staff-groups.ts`, new)

Every route needs `staff_groups:manage`.

| Route | Does |
| --- | --- |
| `GET /staff-groups?q=&state=active\|archived\|all&cursor=&limit=` | list: id, name, description, state, member count (active members only) |
| `POST /staff-groups` | `{ name, description?, memberIds? }` → `201` |
| `GET /staff-groups/:id` | the group and its people; each person has `active` |
| `PATCH /staff-groups/:id` | `{ name?, description?, addMemberIds?, removeMemberIds? }`, at least one |
| `POST /staff-groups/:id/archive`, `/restore` | idempotent |
| `DELETE /staff-groups/:id` | `200`; `409 STAFF_GROUP_IN_USE` (from PR 3a), without naming a task |
| `GET /staff-groups/lookups/administrators?q=&id=` | active administrators by name, at most 20 |

- Members are added and removed, not replaced, so two editors do not undo each other.
- Adding a person twice, or removing one who is absent, changes nothing.
- An unknown or deactivated person to add: `422 STAFF_GROUP_MEMBER_INVALID`. A missing or deleted group: `404 NOT_FOUND`.

## 3. Offers — PR 3a (`tasks.ts`)

### Routes

| Route | Gate | Body | Answers |
| --- | --- | --- | --- |
| `POST /tasks/:id/offers` | `tasks:write` and `tasks:offer` | `{ staffGroupId, replacesOfferId? }` | `201`, the task's detail |
| `POST /tasks/:id/offers/:offerId/accept` | `tasks:read` | none | `200`, the task's detail |
| `POST /tasks/:id/offers/:offerId/decline` | `tasks:read` | none | `200` `{ offer }` |
| `POST /tasks/:id/offers/:offerId/withdraw` | `tasks:write` | none | `200`, the task's detail |
| `GET /tasks/offered` | `tasks:read` | the filters of `/tasks/mine` | tasks offered to the caller's groups and not declined by them: `{ items, total, inGroups }`, at most 100 items |
| `GET /tasks/lookups/staff-groups?q=&id=` | `tasks:read` | | active groups by name; an archived one only by `id`; at most 20 |
| `GET /tasks/lookups/offer-reach?staffGroupId=&taskId=` or `&contextType=&contextId=` | `tasks:write` and `tasks:offer` | | `{ members, eligible }`, numbers only |

- `inGroups` is true when the caller is a member of at least one group that is not deleted. It lets the screen tell "nothing
  is offered to you now" from "you are in no group". It says nothing about tasks the caller may not see.
- `offer-reach` counts active members other than the caller. `eligible` are those who will be told.
- While an offer is **live**, a new one needs `replacesOfferId`. Without it, or with an old one: `409 TASK_OFFER_ENDED` or
  `409 TASK_OFFER_OPEN`. So two people cannot replace each other's offer unseen. An open offer
  that is not live any more is shown to nobody and needs no `replacesOfferId`: the Command ends it (research R4).

### What a caller who may not see the task learns

The first check of each route is the caller's own sight of the task or context.

| Route | Hidden and missing answer alike |
| --- | --- |
| offer, accept, decline, withdraw | `404 TASK_NOT_FOUND` |
| `offer-reach` with `taskId` | `404 TASK_NOT_FOUND` |
| `offer-reach` with a context, and create with an offer in a context | `422 TASK_CONTEXT_INVALID`, as `lookups/assignees` and `POST /tasks` today |
| `offered`, list, board, count, calendar and its counts | the visibility rule is a condition of the read: hidden tasks are neither listed nor counted |
| filters `offeredToGroup`, `linkedId` | an unknown and a real id with no visible task both match nothing |
| calendar with a person or group that may not be chosen | left out and counted in `dropped`; unknown and inactive alike |

### Changed bodies

| Body | Change |
| --- | --- |
| `CreateTaskBody` | `offer?: { staffGroupId }`; not together with assignees or `private`; the route asks `tasks:offer` when present; task and offer are one transaction |
| `UpdateTaskBody` | `seenOfferId?`, only with a change of assignees and no other field; otherwise `400 VALIDATION_FAILED` |
| `TaskStatusChangeBody` | `seenOfferId?` |

`seenOfferId` is optional. When present: refuse with `409 TASK_OFFER_ENDED` when that offer ended before this write; nothing
of the request is written (research R5). Making an offered task private is refused before any other change of the same
request is written.

### Changed answers

`TaskSummary` gains an optional `offer`, present while an offer is live:

```text
offer: { id, staffGroup: { id, name }, exhausted: boolean, announced: boolean }
```

`TaskDetail.offer` adds `offeredBy`, `offeredAt`, `myAnswer`. `TaskDetail.handover` names the last accepted offer:
`{ staffGroup, offeredBy, acceptedBy, acceptedAt }`, or null.
`TaskDetail.permissions` gains `canOffer`, `canAnswerOffer`, `canWithdrawOffer`.

### Filters (PR 3a the API, PR 3c the screens)

`offered=true|false`, `offeredToGroup=<id>` (repeatable), `declinedByAll=true` on the list, board, count and
calendar. `assignee=none` includes offered tasks, as today. An offer that is not live matches none of them.

### Codes

| Code | Status | `reason` |
| --- | --- | --- |
| `TASK_OFFER_INVALID` | 422 | `has_assignee`, `task_closed`, `task_private`, `group_unavailable`, `nobody_eligible` |
| `TASK_OFFER_OPEN` | 409 | `private` (making an offered task private), `offer` (a second offer) |
| `TASK_OFFER_ENDED` | 409 | the `end_reason`; `takenBy: { id, name }` for `accepted` |
| `TASK_OFFER_NOT_MEMBER` | 403 | |

Order of the checks for accept and decline: task visible (`404`), offer belongs to the task (`404`), already accepted by
the caller and still assigned (`200`), offer live (`409`, with the reason that holds when it is dead), member (`403`).

Publishing a draft whose live offer has nobody eligible: `422 TASK_OFFER_INVALID`, `nobody_eligible`; the task stays a
draft. A dead offer (research R4) does not refuse it: publishing closes that offer.

### Settings — PR 3b

`GET /tasks/settings` gains `acceptStatus: { code: string | null, effective: boolean, problem: 'unknown' | 'closing' | null }`.
`PUT /tasks/settings` accepts `acceptStatus: string | null` (`tasks:configure`); a status that does not exist or is
closing is refused with `422`.

## 4. Calendar — PR 4b, extended by 5a and 5b (`tasks.ts`)

`GET /tasks/calendar`, `tasks:read`.

| Query | Rule |
| --- | --- |
| `from`, `to` | days, both included; `to >= from`; at most 45 days, else `400`; given together or not at all; `from` after `0001-01-01`, else `400` (the overdue count needs the day before) |
| `view` | `week` (default) or `month`; used only without `from` and `to`: the server takes its own today and answers that week (from Monday) or that month (six weeks) |
| the list's filters | as `GET /tasks`; without `status` and `statusCategory` only open tasks |
| `person` (PR 5a) | repeatable, at most 50; replaces `assignee`; both together are `400` |
| `staffGroupId` (PR 5b) | may be combined with `person`; replaces `assignee` |

```text
{
  timeZone: 'Europe/Warsaw',
  today: '2026-01-28',
  from: '2026-01-26', to: '2026-02-01',                            // the range answered
  items: [ TaskSummary & { dueTime: '14:00' | null } ],   // ordered by day, no time first, time, number
  truncated: boolean,
  counts: { undated, overdueBefore },
  people?: [ { id, name, counts: { undated, overdueBefore } } ],   // by name, at most 50
  peopleTotal?: number,
  offered?: { group: { id, name }, items: [ … ] },                 // PR 5b
  dropped?: { people: number, group: boolean }
}
```

- **What the counts hold.** Both use the reader's filters (and the person, for a row) plus the queries below. The same
  text, sent to the list, opens exactly the counted tasks. `statusCategory=open` is always part of it, because the list
  without a status also shows closed tasks.

  | Count | Added to the filters |
  | --- | --- |
  | `undated` | `statusCategory=open&noDueDate=true` |
  | `overdueBefore` | `statusCategory=open&overdue=true&dueTo=<the day before from, or the reader's own dueTo when earlier>` |

  On *My tasks* `statusCategory` is implied and is not sent.

  **The reader's filters and the counts.** A filter of the reader's that contradicts a count makes it `0`, and a `0`
  is shown as text, not a link: a `statusCategory` without `open` (both counts), `noDueDate=false` (`undated`),
  `overdue=false` (`overdueBefore`). Every other filter narrows the count and stays in its link, so the number and the
  list behind the link agree: a `statusCategory` holding `open` and more is replaced by `open`, which is what both
  keep; a `status` stays as it is; a `dueTo` of the reader's that is later than the day before `from` does not widen
  the overdue count.
- `items` and `offered.items` together are at most 500.
- My tasks asks with `assignee=me&statusCategory=open&draft=false`, as its board does today.
- `noDueDate=true` is a new filter of the list, *My tasks*, the board and the count.
- `GET /tasks/lookups/calendar-people?q=&id=` (PR 5a), `tasks:read`: active holders of *View tasks*, at most 20 by
  name, at most 50 by id. An id that may not be chosen is left out.

## 5. Preferences — PR 4b, 5a, 5b (`admin-preferences.ts`)

`PATCH /me/preferences`: `listViewModes` accepts `calendar`; `calendarPeople: { [listId]: { people, staffGroupId? } | null }`,
merged per list. The read side stays tolerant: an unknown shape reads as no choice.

## 6. Dependent fields — PR 6 (`custom-fields.ts`)

`CustomFieldDefinitionDto.showWhen: { fieldKey, values } | null`, optional on create and update. The entity-type
information gains `offersShowWhen: boolean`. A refused required field keeps today's code, `CUSTOM_FIELD_VALUE_INVALID`.
