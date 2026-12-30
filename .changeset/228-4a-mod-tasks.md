---
'@endora-commerce/mod-tasks': minor
---

`POST /api/v1/admin/tasks/bulk/assignees/replace` replaces the people named with one person on up to 200 tasks in one request, under `tasks:write` as a change of assignees is. Every other assignee stays, an inactive one included, and the person is on each task once; a task with nobody assigned gets them. Each task that moved has one `tasks.task.assignees_change` history entry carrying the action's `operationId` and still publishes `tasks.task.assignees_changed.v1`, unless it is a draft. A task the person already holds and none of the named people does is `unchanged` and writes nothing; one none of them holds any longer is `skipped` as `no_longer_held`; one whose record the person cannot see is `recipient_no_record_access`; somebody else's private task the caller sees is `private_or_draft`; a hidden, deleted or unknown id is `not_available`. A person who is inactive, removed, unknown or without `tasks:read` is refused with `422 TASK_ASSIGNEE_INVALID` before anything is written. The person and each one replaced get one bell entry for the whole action, none per task and none while `admin_notifications` is off. `POST /api/v1/admin/tasks/bulk/assignees/holders` answers who is assigned to the selected tasks the caller may see, with counts. Changing assignees on one task is unchanged.

A task's history names the people a change of assignees added and removed, and says when the change was part of a bulk change.

After upgrading: changes of assignees in a task's history now show the people by name, earlier changes included.
