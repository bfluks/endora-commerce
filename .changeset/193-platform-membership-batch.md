---
"@endora-commerce/platform": minor
---

`SalesChannelMembershipPort` gains `addManyToChannel` and `removeManyFromChannel`: the set-based form of `addToChannel` / `removeFromChannel` for many entities of one type on one channel (spec 193 R-11). Per entity the outcome is the single call's — one governor decision for the channel, the same bridge rows, one audit row and one `sales_channels.membership_changed` event per changed entity, the at-least-one-channel floor and its fallback — and the result lists the changed ids (`MembershipBatchResult`, exported from `@endora-commerce/platform/kernel`). A floor refusal is decided before any row is deleted, so a refused batch writes nothing. The single-entity methods are unchanged; an implementation of the port outside the platform must add the two methods.
