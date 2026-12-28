---
"@endora-commerce/mod-i18n": minor
---

Two `core` keys no screen reads any more are removed from both languages: `rfq.detail.modify.addLine` and `rfq.detail.modify.remove`. The quote's *Modify* tab names its adds and *Remove* from the `@endora-commerce/mod-quote-requests` bundle; code of your own that read either key gets the key back as its text.
