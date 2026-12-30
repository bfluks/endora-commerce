---
'@endora-commerce/contracts': minor
---

New `record-handovers` exports for the question a replacement on organisations, projects and tasks starts from — who holds the selected records now: `recordSelectionHoldersRequestSchema` (`{ ids }`, 1 to `RECORD_SELECTION_MAX` = 200, each once, read lower-case) and the answer `recordHoldersSchema` (`{ holders: [{ adminUserId, name, active, count }], withoutHolder }`), with their types `RecordSelectionHoldersRequest` and `RecordHolders`.
