---
"@endora-commerce/admin-kit": minor
---

`WebAddressLink` (new, from `@endora-commerce/admin-kit/components`) is the one place a custom-field value becomes a link (`specs/223-project-value-and-parties/`). `<WebAddressLink value={stored} fallback={text} />` draws an anchor only when `webAddressHref(value)` accepts the value, with `target="_blank"`, `rel="noopener noreferrer nofollow"` and an accessible name saying it opens in a new tab; a host typed outside ASCII is followed by its `xn--` form. Anything else, a stored `javascript:` value included, renders `fallback` (nothing when omitted).

`CustomFieldValuesPanel` uses it for definitions with `webAddress: true`: a read value that is an address is a link; in edit mode the input stays and the stored address is linked beside it. A changed value that is not an address is refused at the field, in the reader's language, once the input is left, and that sentence takes the place of a host's refusal of the same field. Definitions without the mark render as before. The three new texts are in the `core` bundle of `@endora-commerce/mod-i18n`.
