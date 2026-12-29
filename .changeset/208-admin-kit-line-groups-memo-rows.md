---
"@endora-commerce/admin-kit": patch
---

`LineGroupsEditor` (table layout) draws each line's rows — the row, its detail row, the drag handle and the line's menu — as a memoised component, drawn again only when something it shows changes: the line object, `renderLine` or `renderLineDetail` (by identity), the line's name or move labels, its place (*Move up* / *Move down* at the ends), the groups it can move to, the drag over it, the keyboard grab, `disabled`, `columnCount`, `labelRows` or `labels`. Its handlers always act on the editor's latest state. A host whose `renderLine` and `renderLineDetail` keep their identity while one line changes (`useCallback`) now has a keystroke in a line redraw that line's rows alone; a host that passes new functions on each render has every row drawn, as before. No prop was added or changed, and the rows' markup is unchanged.
