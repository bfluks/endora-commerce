---
'@endora-commerce/contracts': minor
---

`SalesRepAssignmentRow` gains `orderedAt: Date`, a representative's place in an organisation's order of representatives, earliest first; `createdAt` stays the date of assignment. `SalesRepAssignmentPort.listForOrganization` answers in that order (place, then administrator id). A class that implements the port itself has to return the field.

New `recordSelectionHoldersRequestSchema` (`{ ids }`, 1 to 200, each named once, read lower-case) and `recordSelectionHoldersSchema` (`{ holders: [{ adminUserId, name, active, count }], withoutHolder }`), the present holders of the records ticked for a replacement.

New error code `ORGANIZATION_SALES_REP_NOT_ELIGIBLE` (422): the person who is to become a sales representative is inactive, removed or unknown.
