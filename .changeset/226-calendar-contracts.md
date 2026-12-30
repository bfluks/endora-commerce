---
"@endora-commerce/contracts": minor
---

The task calendar's shapes (spec 226, User Story 4): `TaskCalendarQuerySchema` for `GET /tasks/calendar` — the list's filters with `from` and `to` (days, both included, at most `TASK_CALENDAR_DAYS_MAX` = 45, never from `0001-01-01`) or `view` (`TASK_CALENDAR_VIEWS`, `'week' | 'month'`) — and `TaskCalendarSchema` / `TaskCalendarResponseSchema` for its answer: `timeZone`, `today`, `from`, `to`, `items` (`TaskCalendarItemSchema`, a `TaskSummary` with `dueTime`), `truncated` (more than `TASK_CALENDAR_ITEMS_MAX` = 500) and `counts` (`TaskCalendarCountsSchema`: `undated`, `overdueBefore`). The filter queries of the list, *My tasks*, the board and the count take `noDueDate`. `AdminListViewMode` and `ADMIN_LIST_VIEW_MODES` gain `'calendar'`: code with an exhaustive `switch` or `Record` over `AdminListViewMode` needs a case for it. `addCalendarDays`, `calendarDaysBetween` and `isoWeekday` count `YYYY-MM-DD` days without a time zone.
