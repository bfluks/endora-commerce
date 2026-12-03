---
'@endora-commerce/contracts': patch
'@endora-commerce/mod-organizations': patch
'@endora-commerce/mod-quote-requests': patch
'@endora-commerce/mod-i18n': patch
---

**Quote request parties: the create screen shows each channel's currency** (`specs/194-quote-request-parties/`, T044, FR-021).

`@endora-commerce/contracts`: `OrganizationSalesChannelOptionSchema` (and so `OrganizationSalesChannelsResponseSchema` and `OrganizationSalesChannelOptionsResponseSchema`) gains an optional `defaultCurrency`, an ISO 4217 code. A reply without it still parses.

`@endora-commerce/mod-organizations`: `GET /api/v1/admin/organizations/:id/sales-channels` and `GET /api/v1/admin/organizations/sales-channel-options` send each channel's `defaultCurrency`.

`@endora-commerce/mod-quote-requests`: the admin quote request create screen shows the currency beside each sales channel, and under the field the currency the quote will be priced in. Without `defaultCurrency` it shows the channel code alone, as before.

`@endora-commerce/mod-i18n`: adds `rfqCreate.channelOption` and `rfqCreate.hint.salesChannelCurrency` (English and Polish).
