---
'@endora-commerce/contracts': minor
---

`OpportunityHistoryEntrySchema` gains the optional `people: Array<{ adminUserId, name }>`: the administrators an entry's states name as the assignee, resolved for the reader by first and last name (`null` for one without a name or no longer known). It is absent when the entry names nobody and on an older backend, so a consumer keeps its own fallback.
