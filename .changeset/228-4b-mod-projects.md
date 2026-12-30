---
'@endora-commerce/mod-projects': minor
---

`POST /api/v1/admin/projects/bulk/members/replace` replaces the chosen members of up to 200 projects with one person in one request (`{ toAdminUserId, replaceAdminUserIds, ids }`), under `projects:write` as saving members by hand is. Each project is its own `projects.project.member_set` entry, whose after-state carries the action's `operationId`. The new member gets their own roles and every role of the people replaced, archived ones included, and appears once; every other member stays as they were, inactive ones included, with the same member id. A project without members gets the new member without a role. A project already as asked is `unchanged` and writes nothing; one that none of the chosen people is on is `skipped` as `no_longer_held`; a hidden, deleted or unknown id is `not_available`. The new member must be able to open the project as a member — `projects:read`, and when their reach is limited, every organisation of the project in it, so never an internal project — otherwise that project is `skipped` as `recipient_no_record_access`. An inactive, removed or unknown new member is refused with `422 PROJECT_MEMBER_INVALID` before anything is written. The new member and each person replaced get one bell entry for the whole action, none while `admin_notifications` is off.

`POST /api/v1/admin/projects/bulk/members/holders` (`{ ids }`, `projects:write`) lists the present members of the ticked projects the caller can see, with how many of those projects each is on, and how many have no member.

A project's history marks a change of members that was part of a bulk change. Saving members by hand is unchanged: it still refuses an inactive member.
