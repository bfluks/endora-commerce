---
"@endora-commerce/admin-kit": minor
---

`LineGroupsEditor` takes an optional `getLineMoveLabels(line)`, returning `{ handle, menu }`: the accessible names of that line's drag handle and of its menu trigger, for a line the labels composed around `getLineLabel` (`labels.reorder.itemHandle`, `labels.moveLine` / `labels.moveToGroup`) would not read naturally for. `null`, or the prop left out, keeps those labels, so every existing caller is unchanged. Move announcements still name the line by `getLineLabel`.
