import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { setMobileViewport } from '../../setup';
import {
  ADMIN_ID,
  ORGANIZATION_ID,
  ORGANIZATION_ROLES,
  ORGANIZATION_ROLE_DESIGNER,
  PROJECT_ID,
  ROLES,
  ROLE_MANAGER,
  core,
  detail,
  en,
  pl,
  renderProjects,
} from './projects-fixtures';

/**
 * Creating a Project by hand (`specs/163-projects-and-tasks/`, User Story 1 —
 * tasks T047 and T055; `contracts/admin-surfaces.md` §2, `/projects/new`).
 *
 * Without a Template (`ProjectCreate.from-template.test.tsx`) `POST /projects`
 * requires its Stages, so the form carries a Stage list (name, colour, planned
 * duration; at least one). Members are chosen each with the active Project
 * Roles of `GET /projects/roles`. An empty Organization list is an internal
 * Project, and the form says what that means for who sees it.
 *
 * Organizations and people are found through the module's own lookups
 * (`/projects/lookups/*`, User Story 5 — task T088): a role holding only
 * `projects:*` may not read `/organizations` or `/admin-users`, so those reject
 * here, and the form must neither need nor ask them.
 */

const getSpy = vi.fn();
const postSpy = vi.fn();
/** The Organization roles `GET /projects/organization-roles` answers; none by default, as on installation. */
let organizationRoles: typeof ORGANIZATION_ROLES = [];
const PIOTR_ID = '00000000-0000-4000-8000-000000000c02';

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>(
    '@endora-commerce/admin-kit/lib',
  );
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: (...args: unknown[]) => postSpy(...args),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

const { ApiError } = await import('@endora-commerce/admin-kit/lib');
const { ProjectCreate } = await import('../../../../packages/modules/projects/src/admin/pages/ProjectCreate');

beforeEach(() => {
  setMobileViewport(false);
  getSpy.mockReset();
  postSpy.mockReset();
  automaticValues = false;
  settingAnswer = null;
  organizationRoles = [];
  getSpy.mockImplementation((path: string) => {
    // Every Role: a Template may offer one archived since (User Story 3); the form offers the active ones.
    if (path === '/api/v1/admin/projects/roles') return Promise.resolve({ data: ROLES });
    if (path === '/api/v1/admin/projects/templates?active=true') return Promise.resolve({ data: [] });
    if (path === '/api/v1/admin/projects/organization-roles') return Promise.resolve({ data: organizationRoles });
    if (path.startsWith('/api/v1/admin/projects/lookups/organizations')) {
      return Promise.resolve({ data: [{ id: ORGANIZATION_ID, name: 'Acme' }] });
    }
    if (path.startsWith('/api/v1/admin/projects/lookups/admin-users')) {
      return Promise.resolve({
        data: [
          { id: ADMIN_ID, name: 'Anna Nowak', email: 'anna@example.com' },
          { id: PIOTR_ID, name: 'Piotr Wiśniewski', email: 'piotr@example.com' },
        ],
      });
    }
    if (path === '/api/v1/admin/projects/visibility-setting') {
      return settingAnswer ? settingAnswer() : Promise.resolve({ data: { setting: 'members', automaticValues } });
    }
    if (path.startsWith('/api/v1/admin/projects/lookups/mentionable')) {
      return Promise.resolve({ data: [{ id: ADMIN_ID, name: 'Anna Nowak', email: 'anna@example.com' }] });
    }
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
  postSpy.mockResolvedValue({ data: detail() });
});

function AddressProbe(): ReactElement {
  const location = useLocation();
  return <output data-testid="address">{location.pathname}</output>;
}

/** What `GET /projects/visibility-setting` says of `projects.automatic_values` (223 FR-019). */
let automaticValues = false;
/**
 * How every read of `GET /projects/visibility-setting` is answered while set — the form's and the
 * visibility control's alike — instead of from `automaticValues`.
 */
let settingAnswer: (() => Promise<unknown>) | null = null;
const settingSays = (on: boolean) => (): Promise<unknown> => Promise.resolve({ data: { setting: 'members', automaticValues: on } });
const settingFails = (): Promise<unknown> => Promise.reject(new Error('network'));

async function renderForm(): Promise<void> {
  renderProjects(
    <>
      <ProjectCreate />
      <AddressProbe />
    </>,
    { path: '/projects/new' },
  );
  await screen.findByRole('heading', { name: en('create.title') });
}

/** Open a lookup picker and choose the option whose name starts with `name`. */
async function pick(input: HTMLElement, name: string): Promise<void> {
  await userEvent.click(input);
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`^${name}`) }));
}

function requested(): string[] {
  return getSpy.mock.calls.map(([path]) => path as string);
}

const stagesSection = (): HTMLElement => screen.getByRole('group', { name: en('create.stages.section') });

describe('ProjectCreate', () => {
  it('asks for the Template in the same card as the title, and marks the title required (#1564)', async () => {
    await renderForm();
    const template = screen.getByLabelText(en('create.template.label'));
    const title = screen.getByLabelText(new RegExp(en('field.title')));
    expect(template.closest('[data-slot="card"]')).toBe(title.closest('[data-slot="card"]'));
    expect(title).toHaveAttribute('aria-required', 'true');
    expect(template).toHaveAccessibleDescription(en('create.template.hint'));
  });

  it('refuses to send a Project without a title or a named Stage, and says why', async () => {
    await renderForm();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    expect(screen.getByText(en('create.error.title'))).toBeTruthy();
    expect(screen.getByText(en('create.error.stageName'))).toBeTruthy();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('explains that a Project with no Organization is internal', async () => {
    await renderForm();
    expect(screen.getByText(en('create.internalNote'))).toBeTruthy();
  });

  it('creates the Project with its Stages and Members, then opens it', async () => {
    await renderForm();
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Warehouse fit-out');
    await userEvent.type(screen.getByLabelText(en('field.valueAmount')), '12 500,5');
    await userEvent.type(screen.getByLabelText(en('field.valueCurrency')), 'pln');

    const stages = stagesSection();
    await userEvent.type(within(stages).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    const firstDuration = within(stages).getByLabelText(en('stage.duration', { position: 1 }));
    await userEvent.clear(firstDuration);
    await userEvent.type(firstDuration, '14');
    await userEvent.click(within(stages).getByRole('button', { name: en('create.stages.add') }));
    await userEvent.type(within(stages).getByLabelText(en('stage.name', { position: 2 })), 'Build');

    await userEvent.click(screen.getByRole('button', { name: en('create.members.add') }));
    const members = screen.getByRole('group', { name: en('create.members.section') });
    await pick(within(members).getByLabelText(en('create.members.person', { position: 1 })), 'Anna Nowak');
    await userEvent.click(await within(members).findByRole('checkbox', { name: 'Project Manager' }));

    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    const [path, body] = postSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(path).toBe('/api/v1/admin/projects');
    expect(body).toMatchObject({
      title: 'Warehouse fit-out',
      organizationIds: [],
      value: { amount: '12500.50', currency: 'PLN' },
      members: [{ adminUserId: ADMIN_ID, roleIds: [ROLE_MANAGER] }],
    });
    const sentStages = body['stages'] as Array<Record<string, unknown>>;
    expect(sentStages.map((entry) => [entry['name'], entry['plannedDurationDays']])).toEqual([
      ['Design', 14],
      ['Build', 0],
    ]);
    for (const entry of sentStages) expect(entry['color']).toMatch(/^#[0-9a-f]{6}$/i);
    // Nothing a later story owns is sent.
    expect(body).not.toHaveProperty('templateId');
    expect(body).not.toHaveProperty('customFieldValues');
    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe(`/projects/${PROJECT_ID}`));
  });

  it('writes the description in the reference field: `@` offers people before the Project exists', async () => {
    await renderForm();
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Warehouse fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    const field = screen.getByLabelText(en('field.description'));
    await userEvent.type(field, 'Ask @');
    const list = await screen.findByRole('listbox', { name: core('references.suggest.title.person') });
    expect(within(list).getAllByRole('option').map((option) => option.textContent)).toEqual([
      expect.stringContaining('Anna Nowak'),
    ]);
    await userEvent.keyboard('{Enter}');
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    const [, body] = postSpy.mock.calls[0] as [string, Record<string, unknown>];
    // The chosen person is a token followed by a space, as the kit's field writes it.
    expect(body['description']).toBe(`Ask [[admin_user:${ADMIN_ID}]] `);
    // Asked of the module's own lookup, with no Project to name yet.
    const lookups = requested().filter((path) => path.startsWith('/api/v1/admin/projects/lookups/mentionable'));
    expect(lookups.length).toBeGreaterThan(0);
    for (const path of lookups) expect(path).not.toContain('projectId');
  });

  it('removes and reorders Stages, and keeps at least one', async () => {
    await renderForm();
    const stages = stagesSection();
    expect(within(stages).queryByRole('button', { name: en('stage.remove', { position: 1 }) })).toBeNull();
    await userEvent.type(within(stages).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    await userEvent.click(within(stages).getByRole('button', { name: en('create.stages.add') }));
    await userEvent.type(within(stages).getByLabelText(en('stage.name', { position: 2 })), 'Build');
    await userEvent.click(within(stages).getByRole('button', { name: en('stage.moveUp', { position: 2 }) }));
    expect((within(stages).getByLabelText(en('stage.name', { position: 1 })) as HTMLInputElement).value).toBe('Build');
    await userEvent.click(within(stages).getByRole('button', { name: en('stage.remove', { position: 1 }) }));
    expect((within(stages).getByLabelText(en('stage.name', { position: 1 })) as HTMLInputElement).value).toBe('Design');
    expect(within(stages).queryByLabelText(en('stage.name', { position: 2 }))).toBeNull();
  });

  it('refuses an amount with more than two decimal places instead of rounding it', async () => {
    await renderForm();
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    await userEvent.type(screen.getByLabelText(en('field.valueAmount')), '10.555');
    await userEvent.type(screen.getByLabelText(en('field.valueCurrency')), 'PLN');
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    expect(screen.getByText(en('create.error.value'))).toBeTruthy();
    expect(postSpy).not.toHaveBeenCalled();
  });

  it("shows the server's sentence when the Project is refused", async () => {
    postSpy.mockRejectedValue(
      new ApiError(422, {
        error: {
          code: 'PROJECT_ORGANIZATION_OUT_OF_SCOPE',
          message: 'One of the organizations is not available to you.',
        },
      }),
    );
    await renderForm();
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    expect(await screen.findByText('One of the organizations is not available to you.')).toBeTruthy();
    expect(screen.getByTestId('address').textContent).toBe('/projects/new');
  });
  it('chooses Organizations and people through the module’s own lookups, never another module’s list', async () => {
    await renderForm();
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    await pick(screen.getByLabelText(en('field.organizations')), 'Acme');
    expect(screen.queryByText(en('create.internalNote'))).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    expect((postSpy.mock.calls[0] as [string, Record<string, unknown>])[1]).toMatchObject({ organizationIds: [ORGANIZATION_ID] });
    expect(requested().some((path) => path.startsWith('/api/v1/admin/projects/lookups/organizations'))).toBe(true);
    expect(requested().filter((path) => /^\/api\/v1\/admin\/(organizations|admin-users)/.test(path))).toEqual([]);
  });

  // `specs/223-project-value-and-parties/` FR-028, FR-032: a role beside each Organization only while
  // one is offered, the notice once an Organization is chosen, and the role chosen in the body.
  it.each([
    { label: 'only an archived role exists: no choice, no role sent', roles: () => ORGANIZATION_ROLES.filter((role) => role.archivedAt !== null), choose: null },
    { label: 'an active role exists: chosen and sent', roles: () => ORGANIZATION_ROLES, choose: ORGANIZATION_ROLE_DESIGNER },
  ])('a role for an Organization — $label', async ({ roles, choose }) => {
    organizationRoles = roles();
    await renderForm();
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    expect(screen.queryByText(en('organizations.addedNotice'))).toBeNull();
    await pick(screen.getByLabelText(en('field.organizations')), 'Acme');
    expect(screen.getByText(en('organizations.addedNotice'))).toBeTruthy();
    const choice = en('organizations.roleOf', { name: 'Acme' });
    if (choose) await userEvent.selectOptions(await screen.findByLabelText(choice), choose);
    else await waitFor(() => expect(requested()).toContain('/api/v1/admin/projects/organization-roles'));
    expect(screen.queryByLabelText(choice) === null).toBe(choose === null);
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    const body = (postSpy.mock.calls[0] as [string, Record<string, unknown>])[1];
    expect(body.roles).toEqual(choose ? [{ organizationId: ORGANIZATION_ID, roleId: choose }] : undefined);
  });

  it('a role archived meanwhile: the refusal reads the roles again and keeps the form; the next create sends no such role', async () => {
    organizationRoles = ORGANIZATION_ROLES;
    await renderForm();
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    await pick(screen.getByLabelText(en('field.organizations')), 'Acme');
    const choice = en('organizations.roleOf', { name: 'Acme' });
    await userEvent.selectOptions(await screen.findByLabelText(choice), ORGANIZATION_ROLE_DESIGNER);
    organizationRoles = ORGANIZATION_ROLES.map((role) =>
      role.id === ORGANIZATION_ROLE_DESIGNER ? { ...role, archivedAt: '2026-12-01T00:00:00.000Z' } : role,
    );
    postSpy.mockRejectedValueOnce(
      new ApiError(422, { error: { code: 'PROJECT_ORGANIZATION_ROLE_INVALID', message: 'Choose an organization role from the list.' } }),
    );
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(requested().filter((path) => path === '/api/v1/admin/projects/organization-roles')).toHaveLength(2));
    await waitFor(() => expect(within(screen.getByLabelText(choice)).queryByRole('option', { name: 'Designer' })).toBeNull());
    expect((screen.getByLabelText(new RegExp(en('field.title'))) as HTMLInputElement).value).toBe('Fit-out');

    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
    expect((postSpy.mock.calls[1] as [string, Record<string, unknown>])[1].roles).toBeUndefined();
  });

  it('says who will not see the Project through a live region mounted before it has text, and gives the focus back to the field', async () => {
    await renderForm();
    const live = screen.getByTestId('organizations-added-notice');
    expect(live).toHaveAttribute('role', 'status');
    expect(live.textContent).toBe('');
    const field = screen.getByLabelText(en('field.organizations'));
    await pick(field, 'Acme');
    expect(screen.getByTestId('organizations-added-notice')).toBe(live);
    expect(live.textContent).toBe(en('organizations.addedNotice'));
    await waitFor(() => expect(field).toHaveFocus());
  });

  it('starts with the Organization the address names — the Organization screen’s "New project" (T133)', async () => {
    renderProjects(
      <>
        <ProjectCreate />
        <AddressProbe />
      </>,
      { path: `/projects/new?organizationId=${ORGANIZATION_ID}` },
    );
    await screen.findByRole('heading', { name: en('create.title') });
    expect(await screen.findByRole('button', { name: en('field.organizationsRemove', { name: 'Acme' }) })).toBeTruthy();
    expect(screen.queryByText(en('create.internalNote'))).toBeNull();
    expect(requested()).toContain(`/api/v1/admin/projects/lookups/organizations?id=${ORGANIZATION_ID}`);

    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    expect((postSpy.mock.calls[0] as [string, Record<string, unknown>])[1]).toMatchObject({ organizationIds: [ORGANIZATION_ID] });
  });

  it('starts with no Organization when the one the address names is not in the reader’s reach', async () => {
    getSpy.mockImplementation((path: string) =>
      path.startsWith('/api/v1/admin/projects/lookups/organizations?id=')
        ? Promise.resolve({ data: [] })
        : path === '/api/v1/admin/projects/roles'
          ? Promise.resolve({ data: ROLES })
          : path === '/api/v1/admin/projects/templates?active=true'
            ? Promise.resolve({ data: [] })
            : path === '/api/v1/admin/projects/visibility-setting'
              ? Promise.resolve({ data: { setting: 'members' } })
              : Promise.reject(new Error(`unexpected GET ${path}`)),
    );
    renderProjects(<ProjectCreate />, { path: `/projects/new?organizationId=${ORGANIZATION_ID}` });
    await screen.findByRole('heading', { name: en('create.title') });
    await waitFor(() =>
      expect(requested()).toContain(`/api/v1/admin/projects/lookups/organizations?id=${ORGANIZATION_ID}`),
    );
    expect(screen.getByText(en('create.internalNote'))).toBeTruthy();
  });

  it('sends who sees the Project: following the module setting by default, or members and the people listed', async () => {
    await renderForm();
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
    expect(screen.getByRole('radio', { name: en('visibility.option.inherit') })).toBeChecked();
    expect(await screen.findByText(en('visibility.effect.inheritMembers', { setting: en('settingLabels.projects.visibility.options.members') }))).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: en('visibility.option.members_and_listed') }));
    await pick(screen.getByLabelText(en('visibility.listed.label')), 'Piotr');
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));

    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    expect((postSpy.mock.calls[0] as [string, Record<string, unknown>])[1]).toMatchObject({
      visibility: 'members_and_listed',
      viewerIds: [PIOTR_ID],
    });
  });
});

/**
 * Issue #1449 (UX audit 2026-11-17, DS-19; WORK-16) — every create form ends with the kit's
 * sticky save bar: in view while the form scrolls, the secondary action first and the one
 * primary last (Von Restorff, Jakob).
 */
describe('ProjectCreate — automatic or entered by hand (223 T084)', () => {
  const choice = (key: 'automatic' | 'manual'): HTMLElement =>
    screen.getByRole('radio', { name: new RegExp(en(`value.edit.mode.${key}`)) });
  const fillRequired = async (): Promise<void> => {
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
  };
  const sent = (): Record<string, unknown> => postSpy.mock.calls[0]![1] as Record<string, unknown>;

  it('keeps the value field hints within 80 characters, in English and Polish (#3583)', () => {
    for (const key of ['create.value.automaticHint', 'create.value.manualHint']) {
      expect(en(key).length, key).toBeLessThanOrEqual(80);
      expect(pl(key).length, key).toBeLessThanOrEqual(80);
    }
  });

  it('is automatic by default while automatic values are on, offering no amount that would not take effect', async () => {
    automaticValues = true;
    await renderForm();
    expect(await screen.findByRole('radio', { name: new RegExp(en('value.edit.mode.automatic')) })).toBeChecked();
    expect(screen.queryByLabelText(en('field.valueAmount'), { selector: 'input' })).toBeNull();
    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
    expect(sent()).not.toHaveProperty('value');
    expect(sent()).not.toHaveProperty('valueOverride');
  });

  it.each([
    { case: 'on, entered by hand', on: true, body: { valueOverride: true, value: { amount: '1200.00', currency: 'PLN' } } },
    { case: 'off: no choice, the amount as today', on: false, body: { value: { amount: '1200.00', currency: 'PLN' } } },
  ])('sends the value typed with automatic values $case', async ({ on, body }) => {
    automaticValues = on;
    await renderForm();
    if (on) await userEvent.click(await screen.findByRole('radio', { name: new RegExp(en('value.edit.mode.manual')) }));
    else expect(screen.queryByRole('radio', { name: new RegExp(en('value.edit.mode.manual')) })).toBeNull();
    await fillRequired();
    await userEvent.type(screen.getByLabelText(en(on ? 'value.edit.amount' : 'field.valueAmount'), { selector: 'input' }), '1200');
    await userEvent.type(screen.getByLabelText(en('field.valueCurrency')), 'pln');
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
    expect(sent()).toMatchObject(body);
    if (!on) expect(sent()).not.toHaveProperty('valueOverride');
  });

  it('asks for an amount once entered by hand is chosen', async () => {
    automaticValues = true;
    await renderForm();
    await userEvent.click(await screen.findByRole('radio', { name: new RegExp(en('value.edit.mode.manual')) }));
    expect(choice('manual')).toBeChecked();
    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    expect(await screen.findByText(en('create.error.value'))).toBeInTheDocument();
    expect(postSpy).not.toHaveBeenCalled();
  });
});

describe('ProjectCreate — the setting read after the form opened (223 T084)', () => {
  const choice = (key: 'automatic' | 'manual'): HTMLElement =>
    screen.getByRole('radio', { name: new RegExp(en(`value.edit.mode.${key}`)) });
  const amountInput = (label: string): HTMLElement => screen.getByLabelText(en(label), { selector: 'input' });
  const fillRequired = async (): Promise<void> => {
    await userEvent.type(screen.getByLabelText(new RegExp(en('field.title'))), 'Fit-out');
    await userEvent.type(within(stagesSection()).getByLabelText(en('stage.name', { position: 1 })), 'Design');
  };
  const settingReads = (): number => requested().filter((path) => path === '/api/v1/admin/projects/visibility-setting').length;

  it('keeps an amount typed before automatic values were known on: entered by hand, text and focus kept', async () => {
    const pending: Array<(answer: unknown) => void> = [];
    settingAnswer = () => new Promise((resolve) => pending.push(resolve));
    await renderForm();
    await userEvent.type(amountInput('field.valueAmount'), '1200');
    const typedIn = amountInput('field.valueAmount');
    for (const resolve of pending) resolve({ data: { setting: 'members', automaticValues: true } });
    await waitFor(() => expect(choice('manual')).toBeChecked());
    expect(amountInput('value.edit.amount')).toBe(typedIn);
    expect(typedIn).toHaveValue('1200');
    expect(typedIn).toHaveFocus();
  });

  it('labels the amount Amount while automatic values are on, as the editor does', async () => {
    automaticValues = true;
    await renderForm();
    await userEvent.click(await screen.findByRole('radio', { name: new RegExp(en('value.edit.mode.manual')) }));
    expect(amountInput('value.edit.amount')).toHaveAttribute('id', 'project-create-amount');
  });

  it('takes the amount’s and the currency’s errors away when Automatic is chosen', async () => {
    automaticValues = true;
    await renderForm();
    await userEvent.click(await screen.findByRole('radio', { name: new RegExp(en('value.edit.mode.manual')) }));
    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    expect(await screen.findByText(en('create.error.value'))).toBeInTheDocument();
    expect(screen.getByText(en('create.error.currency'))).toBeInTheDocument();
    await userEvent.click(choice('automatic'));
    expect(screen.queryByText(en('create.error.value'))).toBeNull();
    expect(screen.queryByText(en('create.error.currency'))).toBeNull();
  });

  it.each([
    { case: 'off: the amount as typed', second: settingSays(false), body: { value: { amount: '1200.00', currency: 'PLN' } }, override: false },
    { case: 'on: entered by hand, as typed', second: settingSays(true), body: { value: { amount: '1200.00', currency: 'PLN' }, valueOverride: true }, override: true },
  ])('reads the setting again on submit when it could not be read and a value was typed — $case', async ({ second, body, override }) => {
    settingAnswer = settingFails;
    await renderForm();
    const readsAtOpen = settingReads();
    settingAnswer = second;
    await fillRequired();
    await userEvent.type(amountInput('field.valueAmount'), '1200');
    await userEvent.type(screen.getByLabelText(en('field.valueCurrency')), 'pln');
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
    const sent = postSpy.mock.calls[0]![1] as Record<string, unknown>;
    expect(sent).toMatchObject(body);
    if (!override) expect(sent).not.toHaveProperty('valueOverride');
    expect(settingReads()).toBe(readsAtOpen + 1);
  });

  it('says the value could not be checked when the setting still cannot be read, and keeps the draft', async () => {
    settingAnswer = settingFails;
    await renderForm();
    await fillRequired();
    await userEvent.type(amountInput('field.valueAmount'), '1200');
    await userEvent.type(screen.getByLabelText(en('field.valueCurrency')), 'pln');
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    const said = await screen.findByText(en('create.value.unchecked'));
    expect(postSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(said.closest('[tabindex="-1"]')).toHaveFocus());
    expect(screen.getByRole('button', { name: en('create.submit') })).toBeEnabled();
    expect(screen.getByLabelText(new RegExp(en('field.title')))).toHaveValue('Fit-out');
    expect(amountInput('field.valueAmount')).toHaveValue('1200');
  });

  it('does not read the setting again for a project created without a value', async () => {
    settingAnswer = settingFails;
    await renderForm();
    const readsAtOpen = settingReads();
    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
    expect(postSpy.mock.calls[0]![1]).not.toHaveProperty('value');
    expect(settingReads()).toBe(readsAtOpen);
  });

  /** Every read of the setting held until the test answers it; `answer` answers the ones held so far. */
  const holdSettingReads = (): { answer: (on: boolean) => void; held: () => number } => {
    const pending: Array<(answer: unknown) => void> = [];
    settingAnswer = () => new Promise((resolve) => pending.push(resolve));
    return {
      answer: (on) => {
        for (const resolve of pending.splice(0)) resolve({ data: { setting: 'members', automaticValues: on } });
      },
      held: () => pending.length,
    };
  };
  const typeValue = async (): Promise<void> => {
    await userEvent.type(amountInput('field.valueAmount'), '1200');
    await userEvent.type(screen.getByLabelText(en('field.valueCurrency')), 'pln');
  };

  it('takes the focus in the amount, before automatic values were known on, as entered by hand: the field stays and keeps it', async () => {
    const reads = holdSettingReads();
    await renderForm();
    const amount = amountInput('field.valueAmount');
    amount.focus();
    reads.answer(true);
    await waitFor(() => expect(choice('manual')).toBeChecked());
    expect(amountInput('value.edit.amount')).toBe(amount);
    expect(amount).toHaveFocus();
  });

  it.each([
    { case: 'on: entered by hand', on: true, body: { value: { amount: '1200.00', currency: 'PLN' }, valueOverride: true } },
    { case: 'off: the amount as typed', on: false, body: { value: { amount: '1200.00', currency: 'PLN' } } },
  ])('does not send a typed value before the setting’s first read has answered — $case', async ({ on, body }) => {
    const reads = holdSettingReads();
    await renderForm();
    await fillRequired();
    await typeValue();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    expect(postSpy).not.toHaveBeenCalled();
    reads.answer(on);
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
    const sent = postSpy.mock.calls[0]![1] as Record<string, unknown>;
    expect(sent).toMatchObject(body);
    if (!on) expect(sent).not.toHaveProperty('valueOverride');
  });

  it('is busy while it reads the setting on submit: Create is held and says so', async () => {
    settingAnswer = settingFails;
    await renderForm();
    const reads = holdSettingReads();
    await fillRequired();
    await typeValue();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(reads.held()).toBeGreaterThan(0));
    const create = screen.getByRole('button', { name: en('create.submitting') });
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute('aria-busy', 'true');
    reads.answer(true);
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
  });

  it('locks the value while it reads the setting on submit, keeps the focus in it, and sends what is on screen', async () => {
    settingAnswer = settingFails;
    await renderForm();
    const reads = holdSettingReads();
    await fillRequired();
    await typeValue();
    const amount = amountInput('field.valueAmount');
    // Enter in the amount submits, so the focus is in a field when the read starts.
    await userEvent.type(amount, '{Enter}');
    await waitFor(() => expect(reads.held()).toBeGreaterThan(0));
    expect(amount).toHaveAttribute('readonly');
    expect(screen.getByLabelText(en('field.valueCurrency'))).toHaveAttribute('readonly');
    await userEvent.type(amount, '{Backspace}{Backspace}{Backspace}{Backspace}5');
    expect(amount).toHaveValue('1200');
    expect(amount).toHaveFocus();
    reads.answer(true);
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
    expect(postSpy.mock.calls[0]![1]).toMatchObject({ value: { amount: '1200.00', currency: 'PLN' }, valueOverride: true });
    expect(amount).not.toHaveAttribute('readonly');
  });

  it('sends a title changed while it reads the setting on submit as it is on screen', async () => {
    settingAnswer = settingFails;
    await renderForm();
    const reads = holdSettingReads();
    await fillRequired();
    await typeValue();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(reads.held()).toBeGreaterThan(0));
    const title = screen.getByLabelText(new RegExp(en('field.title')));
    if (!title.hasAttribute('readonly')) await userEvent.type(title, ' B');
    const onScreen = (title as HTMLInputElement).value;
    reads.answer(false);
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
    expect(postSpy.mock.calls[0]![1]).toMatchObject({ title: onScreen.trim() });
  });

  /** The setting's reads one by one, in the order they were asked for. */
  const eachSettingRead = (): Array<{ say: (on: boolean) => void; fail: () => void }> => {
    const reads: Array<{ say: (on: boolean) => void; fail: () => void }> = [];
    settingAnswer = () =>
      new Promise((resolve, reject) =>
        reads.push({
          say: (on) => resolve({ data: { setting: 'members', automaticValues: on } }),
          fail: () => reject(new Error('Down.')),
        }),
      );
    return reads;
  };

  it('keeps Automatic, chosen while it reads the setting on submit, when that read answers', async () => {
    const reads = eachSettingRead();
    await renderForm();
    const atOpen = reads.length;
    await fillRequired();
    await typeValue();
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(reads.length).toBe(atOpen + 1));
    for (const read of reads.slice(0, atOpen)) read.say(true);
    await waitFor(() => expect(choice('manual')).toBeChecked());
    await userEvent.click(choice('automatic'));
    expect(choice('automatic')).toBeChecked();
    reads[atOpen]!.say(true);
    await waitFor(() => expect(postSpy).toHaveBeenCalled());
    expect(postSpy.mock.calls[0]![1]).not.toHaveProperty('valueOverride');
    expect(postSpy.mock.calls[0]![1]).not.toHaveProperty('value');
  });

  it('does not ask again when the first read fails after the read on submit has answered', async () => {
    const reads = eachSettingRead();
    await renderForm();
    const atOpen = reads.length;
    await fillRequired();
    await typeValue();
    postSpy.mockRejectedValueOnce(new Error('Down.'));
    await userEvent.click(screen.getByRole('button', { name: en('create.submit') }));
    await waitFor(() => expect(reads.length).toBe(atOpen + 1));
    reads[atOpen]!.say(false);
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
    for (const read of reads.slice(0, atOpen)) read.fail();
    const create = await screen.findByRole('button', { name: en('create.submit') });
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
    expect(reads.length).toBe(atOpen + 1);
  });
});

describe('ProjectCreate — the sticky save bar (#1449)', () => {
  it('ends the form with Cancel, then Create last', async () => {
    await renderForm();
    const bar = screen.getByRole('button', { name: en('create.submit') }).closest<HTMLElement>('[data-slot="sticky-form-actions"]');
    expect(bar).not.toBeNull();
    expect(bar).toHaveAttribute('data-desktop', 'sticky');
    expect(
      within(bar!)
        .getAllByRole('button')
        .map((button) => button.textContent?.trim()),
    ).toEqual([core('common.action.cancel'), en('create.submit')]);
  });
});
