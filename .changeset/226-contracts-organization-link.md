---
"@endora-commerce/contracts": minor
---

A Task can be linked to an Organization: `TASK_LINK_KINDS` and `TaskLinkKind` gain `'organization'`, accepted by `CreateTaskBody.links`, the link body and the `linkedKind` filter of the list, board and count queries. `TaskLookupOption` gains `personal?: boolean` (a private customer's personal Organization) and `organization?: TaskLookupOrganization` (the Organization of one Order, Quote Request or Opportunity looked up by id, present only when the caller may read it); `TaskLookupOrganizationSchema` is new. Code with an exhaustive `switch` or `Record` over `TaskLinkKind` needs a case for `'organization'`.
