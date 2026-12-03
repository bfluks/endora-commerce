---
"@endora-commerce/mod-customers": minor
---

`@endora-commerce/mod-customers`' `POST /api/v1/admin/customers/:id/impersonate` refuses an administrator whose product visibility is restricted with `403 FORBIDDEN`, `details: { reason: 'product_visibility_restricted', code: 'product_visibility_restricted_impersonation_start' }` (`specs/193-product-visibility-rules/` FR-099, FR-100). The refusal comes after the `customers:impersonate` permission and **before** the customer id's shape and existence are checked, so a refused administrator gets the same answer whether the customer exists, is deleted, is unknown or is not an id at all. The route asks `admin_users`' `ImpersonationPort.assertMayStart`, and `start` asks again. With `product_visibility_rules` absent, disabled or switched off nobody is refused, and the route answers as before.
