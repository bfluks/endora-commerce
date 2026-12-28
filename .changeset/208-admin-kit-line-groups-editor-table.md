---
"@endora-commerce/admin-kit": minor
---

`LineGroupsEditor` gains opt-in table-layout props for the quote screens (`specs/208-quote-line-editing/`), each inert when absent, so the order screens render and behave as before:

- `renderTable?: ({ header, body }) => ReactNode` — the caller renders the `<table>` in its own container from the editor's `<thead>` and row groups, instead of the kit's `Table` and its scroll wrapper. For a table that scrolls inside a container the caller measures (sticky columns, edge shadows), where a second scroll container would capture the sticky cells.
- `labelRows?: boolean` — each line's `<tr>` is named by `getLineLabel` (`aria-label`).
- `spanContentClassName?: string` — a wrapper with this class around the content of the spanning rows the editor renders itself (section heading, empty-group hint, summary, footer), e.g. to keep it in view while the table scrolls sideways.
- `reorderUngrouped?: boolean` — with no group, the bare list's lines are reorderable too: each gets the same drag handle (pointer drag, keyboard on the handle, the same announcements and instructions) and no *Move to group* menu, there being no group to move to. A drop zone after the last line (`labels.dropAtEnd`) shows while a line is dragged, so a pointer drag can put a line last.
- `renderLineDetail?: (line) => ReactNode` — table layout: a second row directly below a line's row, one unnamed cell spanning `columnCount`, holding what it returns (`null` = none; a spanning line never gets one). It moves, drags and is removed with its line and accepts the same drops; the line's row drops its bottom border so the two read as one, and both rows of the line being dragged are shaded (`data-dragging`). List layout: rendered in the line's block, under `renderLine`.
- `stepMoves?: boolean` — a single-pointer alternative to dragging (WCAG 2.5.7), touch included: each line's menu (`moveMenu`) offers *Move up* and *Move down* (`labels.moveLineUp` / `labels.moveLineDown`; the trigger is named by `labels.moveLine`), with and without groups, before the groups to move to. A step crosses into the neighbouring section as the keyboard move does, is announced as it is, is disabled at the list's ends and leaves focus on the line's menu trigger; *Move to group* then returns the focus there too. Without groups it needs `reorderUngrouped`. With it, a drop on a line lands after it when the line is dragged downwards and before it when dragged upwards, the drop mark showing that side (without `stepMoves` a drop still lands before it), and an item dropped on a lower section's heading from a section above lands first in it.

Deleting a group now focuses the next group's name, else the previous group's, else *Add group*, instead of leaving the focus on the page body.
