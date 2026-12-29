---
"@endora-commerce/contracts": minor
---

Change triggers in quote-led CRM (spec 225). `BUILT_IN_QUOTE_TRIGGERS` gains `change_requested` and `change_answered`, after `shared`. Both are built in: `opportunityCommandPort.applyQuoteTrigger` refuses them with `422 VALIDATION_FAILED`, as every built-in trigger. A reader that enumerates the list, such as a trigger mapping screen, shows two more triggers.
