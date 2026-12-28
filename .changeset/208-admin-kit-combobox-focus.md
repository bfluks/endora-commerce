---
"@endora-commerce/admin-kit": patch
---

`Combobox` closes its list whenever the focus leaves the component. An open list that scrolls is no longer a stop in the tab order (Chromium makes a scroller a tab stop): Tab and Shift+Tab from the input go to the next or previous control and close the list, instead of focusing the list and then leaving it open over the control that took the focus. A press on the list keeps the focus in the input; dragging its scrollbar and wheel scrolling keep it open. Every picker built on it (`ProductPicker` and the other kit pickers) follows.
