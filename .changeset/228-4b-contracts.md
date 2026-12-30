---
'@endora-commerce/contracts': minor
---

New `recordSelectionHoldersRequestSchema` (`{ ids }`, 1 to 200, each named once, read lower-case) and `recordSelectionHoldersSchema` (`{ holders: [{ adminUserId, name, active, count }], withoutHolder }`), the present holders of the records ticked for a replacement.
