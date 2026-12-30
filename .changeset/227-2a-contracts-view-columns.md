---
"@endora-commerce/contracts": minor
---

`savedListViewColumnsSchema`, the `visibleColumns` of every list's saved views, accepts up to 100 column ids of up to 80 characters each, the bounds of a list layout (`specs/227-list-layouts/` research R3); it accepted 64 of 64. `SAVED_LIST_VIEW_COLUMNS_MAX` is now 100. A sort field keeps its 64 characters (`SAVED_LIST_VIEW_TOKEN_MAX`). Accepted input only widens.
