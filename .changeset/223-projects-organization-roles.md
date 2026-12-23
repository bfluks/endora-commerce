---
"@endora-commerce/mod-projects": minor
---

Organization roles (`specs/223-project-value-and-parties/` FR-026 – FR-035). An Organization role says what an Organization does in one project; it grants no permission and does not change who sees a project. The list starts empty.

- `GET/POST /api/v1/admin/projects/organization-roles`, `PATCH`/`DELETE …/:id`, `POST …/:id/archive` and `…/restore`, as the project roles and loss reasons; the list is `projects:read`, the writes `projects:configure`. Migration `projects_organization_roles` adds the table and a nullable `role_id` on `project_organizations`.
- `POST /projects` and `PUT /projects/:id/organizations` take `roles`; an Organization not named keeps its role, `roleId: null` takes it away, a change of roles alone is held to `configurationVersion` and moves it. Each change is the audited child action `projects.project.organization_role_set`, and the project's history names the role as it was then. `projectCommandPort.setOrganizations` keeps every role.
- Ids are compared without regard to case: an Organization or role id written in capitals is the same Organization or role. Before, a set of Organizations sent in capitals to `PUT /projects/:id/organizations` was read as removing them all, so the Organizations and their roles could be lost.
- A project merge and an Organization merge carry the roles (the survivor's own is kept, a missing one filled), and each role an Organization comes to hold that way is recorded in the project's history like any other change of role.
- Admin: an *Organization roles* tab under *Project configuration* with its palette action (the *Roles* tab is now *Project roles*), the *Organizations* section on a project's *Overview* (each Organization with its role, edited and saved as one set against the version it was opened from; when somebody else saved first, only the editor's own changes are put onto the set as it now is, and a role both changed shows the editor's value for them to decide), a role choice on *New project*, the role in the *Projects* section of an Organization's screen, and the role changes in the change history.
- A project's change history no longer shows the bare ids of the records a project merge moved.
