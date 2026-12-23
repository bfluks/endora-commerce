---
"@endora-commerce/contracts": minor
---

Organization roles of a project (`specs/223-project-value-and-parties/`). All additive; a client that sends and reads none of it works as before.

- `ProjectOrganizationRoleSchema` (the dictionary entry shape of `ProjectRoleSchema`), `CreateProjectOrganizationRoleBodySchema`, `UpdateProjectOrganizationRoleBodySchema`, `ProjectOrganizationRoleResponseSchema` and `ProjectOrganizationRoleListResponseSchema`, for `…/projects/organization-roles`.
- `ProjectOrganizationRoleInputSchema` (`{ organizationId, roleId | null }`) and an optional `roles` array on `CreateProjectBodySchema` and `SetProjectOrganizationsBodySchema`, at most 50, one entry per Organization; `refineProjectOrganizationRoles` refuses an entry whose Organization is not one of `organizationIds`, comparing ids without regard to case.
- `ProjectOrganizationRoleRefSchema` (`{ id, name, archived }`) and the optional, nullable `role` on each entry of `ProjectSummary.organizations` (and so `ProjectDetail.organizations`).
- The error code `PROJECT_ORGANIZATION_ROLE_INVALID`.
