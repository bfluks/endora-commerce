---
"@endora-commerce/mod-quote-requests": patch
---

`quoteRequestReadPort.findById` reads on the caller's transaction when given `options.em` (`specs/225-quote-decline-reasons/`), so a caller holding a row lock does not wait for a second pooled connection. Without it nothing changes.
