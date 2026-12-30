---
"@endora-commerce/admin-kit": minor
---

`LineGroupsEditor` takes `lineMenuModal?: boolean`: `false` makes each line's menu non-modal, so opening it locks neither the page's scroll nor the pointer outside it (a scrolled page no longer jumps to the top). Nothing covers the page while it is open: capture listeners on the document take the first press outside it — mouse, touch or pen, on the trigger too — which only closes the menu and returns focus to the trigger, activating, focusing or dragging nothing under it; the next press, after a right or middle press too, works normally, and a wheel or a touch scroll that starts outside scrolls the page and its inner scroller as without the menu. Escape, the arrow keys and the deferred item actions are unchanged. `RowActionMenu` takes the matching `modal?: boolean` (default `true`: modal, unchanged).
