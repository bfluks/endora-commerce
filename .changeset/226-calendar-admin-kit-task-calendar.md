---
"@endora-commerce/admin-kit": minor
---

For the task calendar (spec 226, User Story 4):

- `./components`: `ViewModeToggle` takes `modes`, the views it offers in order; without it, the list and the board, as before. `CalendarFrame` takes `focusTitle`: a new value moves focus to the range title once it is drawn; the frame itself does so after *Retry* and *Back to today*, which go away when pressed. `CalendarMonthTable` takes `incomplete` (`IncompleteDays`: `from`, `partial`, `partialLabel`, `unknown`): from that day on a day writes no "+N more" count, the first such day offers a control that calls `onMore`, and later days say they are not shown. Without the new props both draw exactly as before.
- `./lib`: `useNarrowContainer(ref, minWidth)`, whether the element is narrower than `minWidth`, read before the first paint, wide again only 32 px past the line, and the window's width (as `useNarrowScreen`) while the element measures nothing.
