import { useContext, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  ProjectDetail,
  ProjectOrganizationRole,
  ProjectOrganizationRoleInput,
  ProjectOrganizationRoleRef,
} from '@endora-commerce/contracts';
import { ApiError } from '@endora-commerce/admin-kit/lib';
import { Alert, AlertDescription, Label, Select } from '@endora-commerce/admin-kit/ui';
import { InlineEdit } from '@endora-commerce/admin-kit/components';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { projectsApi } from '../api.js';
import { errorMessage } from '../lib/labels.js';
import { ProjectExtensionsContext } from '../lib/use-project-update.js';
import { OrganizationsLookup, type LookupChoice } from './LookupPickers.js';

/**
 * The Organizations of a Project and the role each holds
 * (`specs/223-project-value-and-parties/` FR-028 – FR-033;
 * `contracts/admin-surfaces.md` §3, §6).
 *
 * A role is a label: it grants nothing, and every Organization, with a role or
 * without, counts for who sees the Project as before (FR-031, FR-032). So
 * wherever an Organization is added the screen says that administrators who do
 * not reach it will not see the Project — and names nobody: the only
 * Organizations ever named are the Project's own and those the caller's lookup
 * offers, both within the caller's reach.
 */

/** The roles as the screens offer them: all of them, archived ones included, to name a role held. */
export interface OrganizationRoleOptions {
  readonly roles: readonly ProjectOrganizationRole[];
  readonly loading: boolean;
  readonly failed: boolean;
}

/** Every Organization role, read once — archived ones too, as a Project may still hold one. */
export function useOrganizationRoleOptions(): OrganizationRoleOptions {
  const [state, setState] = useState<OrganizationRoleOptions>({
    roles: [],
    loading: true,
    failed: false,
  });
  useEffect(() => {
    let live = true;
    projectsApi.listOrganizationRoles().then(
      (roles) => live && setState({ roles, loading: false, failed: false }),
      () => live && setState({ roles: [], loading: false, failed: true }),
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** Whether a role choice is offered at all: an active role exists, or an Organization holds one. */
export function offersRoleChoice(
  options: OrganizationRoleOptions,
  held: ReadonlyMap<string, ProjectOrganizationRoleRef>,
): boolean {
  return options.roles.some((role) => role.archivedAt === null) || held.size > 0;
}

export interface OrganizationRoleChoicesProps {
  /** The chosen Organizations, in the order they were chosen. */
  readonly organizations: readonly LookupChoice[];
  /** The role chosen for each Organization, by its id; absent is none. */
  readonly value: Readonly<Record<string, string | null>>;
  readonly onChange: (next: Record<string, string | null>) => void;
  readonly options: OrganizationRoleOptions;
  /** The role each Organization holds now, by its id — an archived one stays offered to it alone. */
  readonly held?: ReadonlyMap<string, ProjectOrganizationRoleRef>;
  readonly disabled?: boolean;
}

/**
 * One role choice beside each chosen Organization, as a group (§6): *No role*,
 * the active roles, and an archived role only where the Organization already
 * holds it, said to be archived and allowed to stay. Drawn only while there is
 * something to choose; a list that cannot be read says so, and the roles held
 * stay as they are.
 */
export function OrganizationRoleChoices({
  organizations,
  value,
  onChange,
  options,
  held = new Map(),
  disabled = false,
}: OrganizationRoleChoicesProps): ReactNode {
  const t = useTranslation('projects');
  if (organizations.length === 0) return null;
  if (options.failed) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t('organizations.rolesUnavailable')}
      </p>
    );
  }
  if (options.loading) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t('organizations.rolesLoading')}
      </p>
    );
  }
  if (!offersRoleChoice(options, held)) return null;
  const active = options.roles.filter((role) => role.archivedAt === null);
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-xs font-medium text-muted-foreground">{t('organizations.rolesLegend')}</legend>
      <ul className="space-y-2">
        {organizations.map((organization, index) => {
          const id = `organization-role-${index}-${organization.id}`;
          const kept = held.get(organization.id);
          const archived = kept?.archived && !active.some((role) => role.id === kept.id) ? kept : null;
          return (
            <li
              key={organization.id}
              className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)] sm:items-center sm:gap-3"
            >
              <Label htmlFor={id} className="[overflow-wrap:anywhere]">
                {organization.name}
              </Label>
              <Select
                id={id}
                className="min-h-11 sm:min-h-9"
                aria-label={t('organizations.roleOf', { name: organization.name })}
                value={value[organization.id] ?? ''}
                onChange={(event): void => onChange({ ...value, [organization.id]: event.target.value || null })}
              >
                <option value="">{t('organizations.noRole')}</option>
                {archived ? (
                  <option value={archived.id}>{t('organizations.roleArchivedKept', { role: archived.name })}</option>
                ) : null}
                {active.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.label}
                  </option>
                ))}
              </Select>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/** FR-032: who will not see the Project once an Organization is added. Names nobody. */
export function AddedOrganizationNotice({ shown }: { readonly shown: boolean }): ReactNode {
  const t = useTranslation('projects');
  if (!shown) return null;
  return (
    <Alert>
      <AlertDescription>{t('organizations.addedNotice')}</AlertDescription>
    </Alert>
  );
}

/** A role as it is read: its name, and that it is archived when it is. */
function roleText(role: ProjectOrganizationRoleRef | null | undefined, t: ReturnType<typeof useTranslation>): string {
  if (!role) return t('organizations.noRole');
  return role.archived ? t('organizations.roleArchived', { role: role.name }) : role.name;
}

interface Draft {
  organizations: LookupChoice[];
  roles: Record<string, string | null>;
}

function heldRoles(project: ProjectDetail): Map<string, ProjectOrganizationRoleRef> {
  return new Map(
    project.organizations.flatMap((organization) =>
      organization.role ? [[organization.id, organization.role] as const] : [],
    ),
  );
}

function draftOf(project: ProjectDetail): Draft {
  return {
    organizations: project.organizations.map(({ id, name }) => ({ id, name })),
    roles: Object.fromEntries(
      project.organizations.map((organization) => [organization.id, organization.role?.id ?? null]),
    ),
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  const ids = (draft: Draft): string =>
    draft.organizations
      .map((organization) => organization.id)
      .sort()
      .join(',');
  return (
    ids(a) === ids(b) &&
    a.organizations.every((organization) => (a.roles[organization.id] ?? null) === (b.roles[organization.id] ?? null))
  );
}

function isProjectChanged(failure: unknown): boolean {
  return failure instanceof ApiError && failure.status === 409 && failure.envelope.error.code === 'PROJECT_CHANGED';
}

export interface ProjectOrganizationsProps {
  readonly project: ProjectDetail;
  readonly onChange: (next: ProjectDetail) => void;
}

/**
 * The *Organizations* section of a Project's *Overview* (§3): each by name with
 * its role. A writer edits the set where it is shown — add through the
 * reach-limited lookup, choose a role or none, remove — and one *Save* sends
 * the whole set with the roles under `configurationVersion`. A refusal keeps
 * the draft and says why; somebody else's change first puts the current
 * Project on screen and keeps the draft, as every edit of the Project does. A
 * reader sees the roles and no control.
 */
export function ProjectOrganizations({ project, onChange }: ProjectOrganizationsProps): ReactNode {
  const t = useTranslation('projects');
  const { modules } = useContext(ProjectExtensionsContext);
  const navigate = useNavigate();
  const options = useOrganizationRoleOptions();
  const held = heldRoles(project);
  const label = t('organizations.section');

  const save = async (draft: Draft): Promise<void> => {
    const organizationIds = draft.organizations.map((organization) => organization.id);
    // A list that could not be read sends no roles: each Organization that stays keeps its own (FR-033).
    const roles: ProjectOrganizationRoleInput[] | undefined = options.failed
      ? undefined
      : organizationIds.map((organizationId) => ({
          organizationId,
          roleId: draft.roles[organizationId] ?? null,
        }));
    let answer: Awaited<ReturnType<typeof projectsApi.setOrganizations>>;
    try {
      answer = await projectsApi.setOrganizations(project.id, {
        organizationIds,
        ...(roles ? { roles } : {}),
        configurationVersion: project.configurationVersion,
      });
    } catch (failure) {
      if (isProjectChanged(failure)) {
        let reread: ProjectDetail;
        try {
          reread = await projectsApi.getProject(project.id, modules);
        } catch {
          throw new Error(errorMessage(failure, t('organizations.saveError')));
        }
        onChange(reread);
        throw new Error(t('inlineEdit.conflict'));
      }
      throw new Error(errorMessage(failure, t('organizations.saveError')));
    }
    if ('outOfReach' in answer) {
      // The change stands and took the Project out of the caller's own reach (T144 F3).
      void navigate('/projects');
      return;
    }
    // The set's answer carries no slot values; the ones on screen are unchanged by it.
    onChange(project.extensions === undefined ? answer : { ...answer, extensions: project.extensions });
  };

  return (
    <section className="space-y-3" aria-labelledby={`project-organizations-${project.id}`}>
      <h3 id={`project-organizations-${project.id}`} className="text-sm font-semibold">
        {label}
      </h3>
      <InlineEdit<Draft>
        label={label}
        labelVisible={false}
        group
        canEdit={project.permissions.canWrite}
        display={
          project.organizations.length === 0 ? (
            <span className="text-muted-foreground">{t('organizations.internal')}</span>
          ) : (
            <ul className="space-y-1">
              {project.organizations.map((organization) => (
                <li key={organization.id} className="flex flex-wrap gap-x-2">
                  <span className="font-medium">{organization.name}</span>
                  <span className="text-muted-foreground">{roleText(organization.role, t)}</span>
                </li>
              ))}
            </ul>
          )
        }
        initial={(): Draft => draftOf(project)}
        unchanged={(draft): boolean => sameDraft(draft, draftOf(project))}
        save={save}
        editor={({ id, labelId, draft, setDraft, busy, errorId, describedBy }): ReactNode => {
          const known = new Set(project.organizations.map((organization) => organization.id));
          return (
            <div role="group" aria-labelledby={labelId} className="space-y-3">
              <OrganizationsLookup
                id={id}
                ariaLabel={t('field.organizations')}
                value={draft.organizations}
                onChange={(organizations): void => setDraft({ ...draft, organizations })}
                max={50}
                disabled={busy}
                placeholder={t('field.organizationsPlaceholder')}
                removeLabel={(name): string => t('field.organizationsRemove', { name })}
                describedBy={describedBy}
                invalid={errorId !== undefined}
              />
              {draft.organizations.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('create.internalNote')}</p>
              ) : null}
              <AddedOrganizationNotice
                shown={draft.organizations.some((organization) => !known.has(organization.id))}
              />
              <OrganizationRoleChoices
                organizations={draft.organizations}
                value={draft.roles}
                onChange={(roles): void => setDraft({ ...draft, roles })}
                options={options}
                held={held}
                disabled={busy}
              />
            </div>
          );
        }}
      />
    </section>
  );
}
