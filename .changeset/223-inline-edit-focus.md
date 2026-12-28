---
'@endora-commerce/admin-kit': minor
---

`InlineEdit`: the focus after a submit no longer depends on timing. An invalid draft moves the focus to the first control its editor marks `aria-invalid` (an editor that marks none keeps the focus where it was), and a refused save gives it back to the control once the field is no longer held, instead of from a timer that could run while the control was still disabled and leave the focus on the page. The new optional `refusalFocus: 'message'` puts the focus on the sentence of the refusal instead, for an editor whose control may not hold it.
