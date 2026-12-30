---
"@endora-commerce/admin-kit": minor
---

The parts of a calendar that know no entry, moved from CRM's calendar, are published so that every calendar of the Admin UI looks and behaves alike:

- `./components`: `CalendarFrame` (toolbar with *Today*, *Previous*, *Next*, the range title, *Go to date* and the switch of views; the loading, empty and error states in words; the link that skips the calendar) and `CalendarMonthTable` (a table of six weeks from Monday that draws an entry through `renderEntry`, three a day and then "+N more", which calls `onMore(day)`), with `CalendarFrameProps` and `CalendarMonthTableProps`. Both take `today` as a prop and never ask the browser for the date. `CalendarFrame` accepts `null` for `date` and `today` while a caller does not know them yet: the controls that need them are disabled, and loading, error and *Retry* work. Also `SegmentedRadio` with `SegmentedRadioProps`, the date functions on day keys (`dayKeyOf`, `isDayKey`, `localDate`, `addDays`, `daysFrom`, `weekDays`, `visibleRange`, `rangeCovers`, `rangeTitle`, with `CALENDAR_VIEWS`, `AGENDA_DAYS` and the types `DayKey`, `CalendarView`, `CalendarRange`) and the labels of a day (`dayHeadingLabel`, `fullDayLabel`, `shortWeekdayLabel`, `dayNumberLabel`). `CalendarRange` excludes its `to` day, unlike `./lib`'s `DayRange`.
- `./lib`: `useNarrowScreen()`, whether the window is narrower than 640 px.
- `./ui`: `DateInput` takes an optional `today` (`YYYY-MM-DD`), the day its arrow keys start an empty field on and its calendar marks; without it, the browser's day, as before. `CalendarFrame` passes its own.

Nothing already published changes in behaviour.
