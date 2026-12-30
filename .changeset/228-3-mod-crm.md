---
'@endora-commerce/mod-crm': minor
---

The default assignee of a new opportunity is the active representative first in the organisation's order of representatives (`orderedAt`), no longer the longest-standing assignment. The two are the same until representatives are replaced in bulk on the organisation list: the new representative then takes the place of the person replaced, so opportunities that went to them go to their successor.
