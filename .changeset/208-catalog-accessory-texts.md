---
"@endora-commerce/mod-catalog": patch
---

The product editor's empty *Accessories* list now says that accessories are suggested to the representative when the product is added to a quote in the admin panel, and never shown to customers (English and Polish), since the quote's *Modify* tab and the *Create quote request* screen of `@endora-commerce/mod-quote-requests` suggest them. The quote product picker on those screens offers the admin product list's attribute filter (`filter[attr.<key>]`).
