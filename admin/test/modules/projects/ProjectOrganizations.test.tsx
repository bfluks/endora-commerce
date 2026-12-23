import { useState, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectDetail } from '@endora-commerce/contracts';
import {
  ORGANIZATION_ID,
  ORGANIZATION_ROLES,
  ORGANIZATION_ROLE_DESIGNER,
  ORGANIZATION_ROLE_INSTALLER,
  ORGANIZATION_ROLE_RETIRED,
  PROJECT_ID,
  core,
  detail,
  en,
  renderProjects,
} from './projects-fixtures';

/**
 * The *Organizations* section of a Project's *Overview*
 * (`specs/223-project-value-and-parties/` FR-028, FR-030, FR-032;
 * `contracts/admin-surfaces.md` §3): each Organization with its role, edited
 * in place by a writer and saved whole, once, against `configurationVersion`.
 */

const getSpy = vi.fn();
const putSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>(
    '@endora-commerce/admin-kit/lib',
  );
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: vi.fn(),
      put: (...args: unknown[]) => putSpy(...args),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

const { ApiError } = await import('@endora-commerce/admin-kit/lib');
const { ProjectOrganizations } = await import(
  '../../../../packages/modules/projects/src/admin/components/ProjectOrganizations'
);

const BETA_ID = '00000000-0000-4000-8000-0000000000a2';
const GAMMA_ID = '00000000-0000-4000-8000-0000000000a3';
const PUT = `/api/v1/admin/projects/${PROJECT_ID}/organizations`;

/** Acme holds a role archived since; Gamma holds none. */
const HELD = detail({
  configurationVersion: 4,
  organizations: [
    { id: ORGANIZATION_ID, name: 'Acme', role: { id: ORGANIZATION_ROLE_RETIRED, name: 'Surveyor', archived: true } },
    { id: GAMMA_ID, name: 'Gamma', role: null },
  ],
});

let reread: ProjectDetail;

beforeEach(() => {
  getSpy.mockReset();
  putSpy.mockReset();
  reread = detail({ ...HELD, configurationVersion: 5 });
  getSpy.mockImplementation((path: string) => {
    if (path === '/api/v1/admin/projects/organization-roles') return Promise.resolve({ data: ORGANIZATION_ROLES });
    if (path.startsWith('/api/v1/admin/projects/lookups/organizations')) {
      return Promise.resolve({ data: [{ id: BETA_ID, name: 'Beta' }] });
    }
    if (path === `/api/v1/admin/projects/${PROJECT_ID}`) return Promise.resolve({ data: reread });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
});

/** The section over a Project the screen keeps, as the Overview does. */
function Section({ initial }: { initial: ProjectDetail }): ReactElement {
  const [project, setProject] = useState(initial);
  return <ProjectOrganizations project={project} onChange={setProject} />;
}

function section(): HTMLElement {
  return screen.getByRole('region', { name: en('organizations.section') });
}

async function openEditor(): Promise<HTMLElement> {
  renderProjects(<Section initial={HELD} />, { path: `/projects/${PROJECT_ID}` });
  await userEvent.click(within(section()).getByRole('button', { name: core('common.inlineEdit.edit', { field: en('organizations.section') }) }));
  return section();
}

async function addBeta(region: HTMLElement): Promise<void> {
  await userEvent.click(within(region).getByRole('combobox', { name: en('field.organizations') }));
  await userEvent.click(await screen.findByRole('option', { name: /^Beta/ }));
}

const save = (region: HTMLElement): Promise<void> =>
  userEvent.click(within(region).getByRole('button', { name: core('common.action.save') }));

describe('ProjectOrganizations', () => {
  it('adds, sets a role and removes in one draft, says who will not see the project, and saves the whole set once', async () => {
    const region = await openEditor();
    expect(within(region).queryByText(en('organizations.addedNotice'))).toBeNull();
    await addBeta(region);
    // Positive control for the notice: it comes with the Organization added, naming nobody.
    expect(within(region).getByText(en('organizations.addedNotice'))).toBeTruthy();
    await userEvent.selectOptions(
      await within(region).findByLabelText(en('organizations.roleOf', { name: 'Beta' })),
      ORGANIZATION_ROLE_INSTALLER,
    );
    // The archived role Acme holds stays offered to Acme alone, said to be archived.
    const acme = within(region).getByLabelText(en('organizations.roleOf', { name: 'Acme' }));
    expect((acme as HTMLSelectElement).value).toBe(ORGANIZATION_ROLE_RETIRED);
    const beta = within(region).getByLabelText(en('organizations.roleOf', { name: 'Beta' }));
    expect(within(beta).queryByRole('option', { name: en('organizations.roleArchivedKept', { role: 'Surveyor' }) })).toBeNull();
    await userEvent.click(within(region).getByRole('button', { name: en('field.organizationsRemove', { name: 'Gamma' }) }));
    putSpy.mockResolvedValue({
      data: detail({
        configurationVersion: 5,
        organizations: [
          HELD.organizations[0]!,
          { id: BETA_ID, name: 'Beta', role: { id: ORGANIZATION_ROLE_INSTALLER, name: 'Installer', archived: false } },
        ],
      }),
    });
    await save(region);

    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(putSpy).toHaveBeenCalledWith(PUT, {
      organizationIds: [ORGANIZATION_ID, BETA_ID],
      roles: [
        { organizationId: ORGANIZATION_ID, roleId: ORGANIZATION_ROLE_RETIRED },
        { organizationId: BETA_ID, roleId: ORGANIZATION_ROLE_INSTALLER },
      ],
      configurationVersion: 4,
    });
    expect(await within(region).findByText('Installer')).toBeTruthy();
    expect(within(region).queryByText('Gamma')).toBeNull();
  });

  it('a refusal keeps the draft, says why where the focus lands, and sends nothing else', async () => {
    const region = await openEditor();
    await addBeta(region);
    await userEvent.click(within(region).getByRole('button', { name: en('field.organizationsRemove', { name: 'Gamma' }) }));
    putSpy.mockRejectedValue(
      new ApiError(409, {
        error: { code: 'PROJECT_ORGANIZATION_IN_USE', message: 'A record of this organization is linked to the project.' },
      }),
    );
    await save(region);

    const lookup = within(region).getByRole('combobox', { name: en('field.organizations') });
    expect(await within(region).findByText('A record of this organization is linked to the project.')).toBeTruthy();
    await waitFor(() => expect(lookup).toHaveFocus());
    expect(lookup).toHaveAttribute('aria-invalid', 'true');
    expect(within(region).getByRole('button', { name: en('field.organizationsRemove', { name: 'Beta' }) })).toBeTruthy();
    expect(within(region).queryByRole('button', { name: en('field.organizationsRemove', { name: 'Gamma' }) })).toBeNull();
    expect(getSpy).not.toHaveBeenCalledWith(`/api/v1/admin/projects/${PROJECT_ID}`);
  });

  it('somebody else saving first puts the current project on screen, keeps the draft, and the next save is held to the new version', async () => {
    const region = await openEditor();
    await userEvent.selectOptions(
      await within(region).findByLabelText(en('organizations.roleOf', { name: 'Gamma' })),
      ORGANIZATION_ROLE_DESIGNER,
    );
    putSpy.mockRejectedValueOnce(
      new ApiError(409, { error: { code: 'PROJECT_CHANGED', message: 'The project has changed.' } }),
    );
    await save(region);
    expect(await within(region).findByText(en('inlineEdit.conflict'))).toBeTruthy();
    expect(getSpy).toHaveBeenCalledWith(`/api/v1/admin/projects/${PROJECT_ID}`);
    expect((within(region).getByLabelText(en('organizations.roleOf', { name: 'Gamma' })) as HTMLSelectElement).value).toBe(
      ORGANIZATION_ROLE_DESIGNER,
    );

    putSpy.mockResolvedValueOnce({ data: reread });
    await save(region);
    expect(putSpy).toHaveBeenLastCalledWith(PUT, expect.objectContaining({ configurationVersion: 5 }));
  });

  it('a reader sees each Organization with its role, the archived one said to be archived, and no control', async () => {
    renderProjects(<Section initial={{ ...HELD, permissions: { canWrite: false, canConfigure: false } }} />, {
      path: `/projects/${PROJECT_ID}`,
      permissions: ['projects:read'],
    });
    const region = section();
    expect(within(region).getByText(en('organizations.roleArchived', { role: 'Surveyor' }))).toBeTruthy();
    expect(within(region).getByText(en('organizations.noRole'))).toBeTruthy();
    expect(within(region).queryByRole('button')).toBeNull();
  });
});
