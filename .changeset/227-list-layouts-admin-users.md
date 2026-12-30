---
"@endora-commerce/mod-admin-users": minor
---

`PATCH /api/v1/admin/me/preferences` stores `listLayouts`, merged per list under the row lock the other list maps use, and refuses with 400 `VALIDATION_FAILED`, writing nothing of the request, when the merged map would pass 128 lists or 32 KiB. Every answer, and `GET /api/v1/admin/me`, carries `listLayouts` (`{}` when nothing is stored). Not audited, as the other preferences (`specs/227-list-layouts/`).
