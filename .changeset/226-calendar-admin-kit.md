---
"@endora-commerce/admin-kit": minor
---

The parts of a calendar that know no entry, moved from CRM's calendar, are published so that every calendar of the Admin UI looks and behaves alike:

- `./components`: `CalendarFrame` (toolbar with *Today*, *Previous*, *Next*, the range title, *Go to date* and the switch of views; the loading, empty and error states in words; the link that skips the calendar) and `CalendarMonthTable` (a table of six weeks from Monday that draws an entry through `renderEntry`, three a day and then "+N more", which calls `onMore(day)`). Both take `today` as a prop and never ask the browser for the date. Also `SegmentedRadio`, the date functions on day keys (`dayKeyOf`, `isDayKey`, `localDate`, `addDays`, `daysBetween`, `daysFrom`, `weekStart`, `weekDays`, `monthStart`, `sameMonth`, `monthMatrix`, `visibleRange`, `rangeCovers`, `shiftDate`, `rangeTitle`, with `CALENDAR_VIEWS`, `AGENDA_DAYS`, `MONTH_ROWS` and the types `DayKey`, `CalendarView`, `CalendarRange`) and the labels of a day (`dayHeadingLabel`, `fullDayLabel`, `shortWeekdayLabel`, `longWeekdayLabel`, `dayNumberLabel`). `CalendarRange` excludes its `to` day, unlike `./lib`'s `DayRange`.
- `./lib`: `useNarrowScreen()`, whether the window is narrower than 640 px.

Nothing already published changes.
