---
"@endora-commerce/admin-kit": minor
---

`useGroupedReorder` takes `directionalDrop?: boolean` and returns two more members, inert for a caller that does not use them:

- `draggingItemId` — the item a pointer drag carries, set just after the drag starts and cleared when it ends.
- `getSectionHeadingProps(key)` — the drop props of a section's heading. With `directionalDrop` an item dropped on a lower section's heading from a section above lands first in it; every other drop there, and every drop on the rest of the section, lands at its end as before.

With `directionalDrop` a drop on an item lands after it when the item is dragged downwards and before it when dragged upwards. `LineGroupsEditor` sets it with `stepMoves` and puts the heading props on each group heading.
