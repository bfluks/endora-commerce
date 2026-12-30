---
"@endora-commerce/contracts": minor
---

A seventh administrator preference, `listLayouts`, in `ADMIN_PREFERENCE_KEYS` (`specs/227-list-layouts/`): per list id, the ids of the columns the list shows, in order. `adminPreferencesPatchSchema` accepts it per list, `null` forgetting a list; a layout holds 1 to 100 distinct ids, each matching `adminListLayoutColumnIdSchema` (1 to 80 characters), and at most `ADMIN_LIST_LAYOUTS_MAX` (128) lists. `adminPreferencesSchema` reads it as `{}` when absent and drops a malformed entry while keeping the others. New exports: `adminListLayoutSchema`, `adminListLayoutColumnIdSchema`, `ADMIN_LIST_LAYOUTS_MAX`, `ADMIN_LIST_LAYOUT_COLUMNS_MAX`, `ADMIN_LIST_LAYOUT_COLUMN_ID_MAX`, `ADMIN_LIST_LAYOUTS_BYTES_MAX`. A consumer that builds a whole `AdminPreferences` value by hand now needs `listLayouts: {}`, or can spread `ADMIN_PREFERENCES_DEFAULTS`.
