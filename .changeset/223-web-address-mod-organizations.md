---
"@endora-commerce/mod-organizations": patch
---

An Organization merge no longer defaults a custom field to the merged-away value when that value would be refused (`specs/223-project-value-and-parties/`): an empty survivor field marked as a web address keeps its own value by default when the merged-away record holds a value that is not an address, so the merge is not refused with `422` unless the operator chooses that value. The difference is still listed in the preview. The preview, the start and the finalize hold the same defaults, through the new `refusedCustomFieldFills`. The Organization editor hands the custom-field panel its stored values, so a web-address link follows the saved address, not the text being typed.
