---
"@endora-commerce/mod-quote-requests": minor
---

The quote's *Overview* tab shows each line with what identifies it in the catalogue: a 40 px thumbnail (a placeholder when there is none), the product code, and — for an administrator with `catalog:read` — a link that opens the product's admin page in a new tab. The attribute columns chosen in `quote_requests.line_attribute_columns` follow the product column, in the chosen order. Under each line, after the customer's note (now labelled *Customer's note*), the representative's description is shown with the label *Description for the customer*, and separators appear as bands at their places; a separator in a group with no line carries *Hidden from the customer: empty group*. When `quote_requests.kind_attribute` names a single-select attribute, a *Summary by product kind* under the totals gives quantity and net value per kind, *Unclassified* last; a line without an agreed price counts in quantity only, so its total row is the priced lines total, a value with no priced line behind it shows a dash, and a note says how many lines have no agreed price.

A line whose product was deleted, or that the administrator may not see, shows the placeholder and the name stored on the line, with no code, values or link, and counts as *Unclassified*. With many columns the table scrolls sideways: the product column stays in view, and from medium widths the line total with its net, VAT and gross labels; while it overflows the table is a named region a keyboard can focus and scroll. If the line catalogue cannot be read, the lines, prices and totals still show, with a note and *Retry*.

`quote_requests.line_attribute_columns` and `quote_requests.kind_attribute` are no longer hidden: the Settings screen lists them, edited with the catalogue's attribute picker, and the generic settings routes (`GET /api/v1/admin/settings/:code`, `PUT …/value`, `DELETE …/values`) serve them instead of answering 404. Writes still run the line-settings validator and are refused for a single sales channel; while the module is off both settings are read-only and keep their values.

The module bundle gains the `quoteLines.*` keys in English and Polish.
