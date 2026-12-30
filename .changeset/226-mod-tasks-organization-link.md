---
"@endora-commerce/mod-tasks": minor
---

Tasks can be linked to customer Organizations (spec 226, User Story 1). An Organization's screen gets a *Tasks* tab (`tasks.linked` on `organization.detail.tabs`) that lists the Tasks linked to it and counts the open ones. A Task added from an Order, a Quote Request or an Opportunity is prefilled with that record's Organization when the reader may read it, and each prefilled link can be removed before saving. The link picker and the list filter offer Organizations to holders of `customers:read` or `customers:manage`, within their reach, and mark a private customer's personal Organization. Links follow a merged Organization to the one that stays, and the merge preview counts them. The module now depends on `organizations`. A link past a Task's limit of 20 is refused with `TASK_LINK_INVALID`, `details.code` `links_full` and `details.max`, in a sentence naming the limit.
