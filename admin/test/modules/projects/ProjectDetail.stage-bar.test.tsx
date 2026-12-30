import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectDetail } from '@endora-commerce/contracts';
import { setMobileViewport } from '../../setup';
import {
  LOSS_REASONS,
  ORGANIZATION_ROLES,
  PROJECT_ID,
  REASON_PRICE,
  ROLES,
  STAGE_BUILD,
  STAGE_DESIGN,
  STAGE_HANDOVER,
  WIN_REASONS,
  WIN_REASON_SPEED,
  core,
  detail,
  en,
  renderProjects,
  stage,
} from './projects-fixtures';

/**
 * A Project's screen and its Stage bar (`specs/163-projects-and-tasks/`, User
 * Story 1 — tasks T047 and T056; `contracts/admin-surfaces.md` §2).
 *
 * The bar draws every Stage in order with the current one marked, and offers
 * **only what the Project may do next**: a button per permitted move out of the
 * current Stage (the server's `moves`), "Close as completed" only where the
 * current Stage permits it, "Close as lost" through a dialog that will not send
 * without a loss reason, and "Reopen" on a closed Project. Every write names the
 * `version` it was read at; a 409 is shown in the server's words and the Project
 * is read again. Without `canWrite` the bar is a picture.
 */

const getSpy = vi.fn();
const postSpy = vi.fn();
const putSpy = vi.fn();
const patchSpy = vi.fn();
const deleteSpy = vi.fn();

vi.mock('echarts', () => {
  const chart = {
    setOption: (): void => {},
    resize: (): void => {},
    dispose: (): void => {},
    on: (): void => {},
    off: (): void => {},
    dispatchAction: (): void => {},
  };
  return { init: () => chart, default: { init: () => chart } };
});

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>(
    '@endora-commerce/admin-kit/lib',
  );
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: (...args: unknown[]) => postSpy(...args),
      put: (...args: unknown[]) => putSpy(...args),
      patch: (...args: unknown[]) => patchSpy(...args),
      delete: (...args: unknown[]) => deleteSpy(...args),
    },
  };
});

const { ApiError } = await import('@endora-commerce/admin-kit/lib');
const { ProjectDetail: ProjectDetailPage } = await import(
  '../../../../packages/modules/projects/src/admin/pages/ProjectDetail'
);

const DETAIL_PATH = `/api/v1/admin/projects/${PROJECT_ID}`;

let current: ProjectDetail = detail();
let winReasons: typeof WIN_REASONS = [];
let organizationRoles: typeof ORGANIZATION_ROLES = [];

beforeEach(() => {
  setMobileViewport(false);
  for (const spy of [getSpy, postSpy, putSpy, patchSpy, deleteSpy]) spy.mockReset();
  current = detail();
  winReasons = [];
  organizationRoles = [];
  getSpy.mockImplementation((path: string) => {
    if (path === DETAIL_PATH) return Promise.resolve({ data: current });
    if (path === '/api/v1/admin/projects/loss-reasons?active=true') return Promise.resolve({ data: LOSS_REASONS });
    if (path === '/api/v1/admin/projects/win-reasons?active=true') return Promise.resolve({ data: winReasons });
    if (path === '/api/v1/admin/projects/organization-roles?active=true') return Promise.resolve({ data: organizationRoles });
    if (path === '/api/v1/admin/projects/roles') return Promise.resolve({ data: ROLES });
    if (path === `${DETAIL_PATH}/stage-history`) return Promise.resolve({ data: [] });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
});

async function renderPage(options: { permissions?: readonly string[]; search?: string } = {}): Promise<void> {
  renderProjects(<ProjectDetailPage />, {
    path: `/projects/${PROJECT_ID}${options.search ?? ''}`,
    pattern: '/projects/:id',
    ...(options.permissions ? { permissions: options.permissions } : {}),
  });
  await screen.findByRole('heading', { name: /Warehouse fit-out/ });
}

const bar = (): HTMLElement => screen.getByRole('region', { name: en('stageBar.heading') });

describe('ProjectDetail — the header', () => {
  it('names the Project, its state, value and Organizations', async () => {
    await renderPage();
    expect(screen.getAllByText('PRJ-000001').length).toBeGreaterThan(0);
    expect(screen.getAllByText(en('state.open')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Acme').length).toBeGreaterThan(0);
  });

  it('says the Project is not available when the server answers 404', async () => {
    getSpy.mockImplementation(() =>
      Promise.reject(
        new ApiError(404, {
          error: { code: 'PROJECT_NOT_FOUND', message: 'This project does not exist or is not available to you.' },
        }),
      ),
    );
    renderProjects(<ProjectDetailPage />, { path: `/projects/${PROJECT_ID}`, pattern: '/projects/:id' });
    expect(await screen.findByText('This project does not exist or is not available to you.')).toBeTruthy();
  });
});

describe('ProjectDetail — the Stage bar', () => {
  it('draws every Stage in order, the current one marked', async () => {
    await renderPage();
    const steps = within(bar()).getAllByRole('listitem').filter((item) => item.hasAttribute('data-stage'));
    expect(steps.map((item) => item.getAttribute('data-stage'))).toEqual([STAGE_DESIGN, STAGE_BUILD, STAGE_HANDOVER]);
    expect(steps[0]?.getAttribute('aria-current')).toBe('step');
    expect(steps[1]?.hasAttribute('aria-current')).toBe(false);
  });

  it('offers a button only for each move the workflow permits from the current Stage', async () => {
    await renderPage();
    expect(within(bar()).getByRole('button', { name: en('stageBar.moveTo', { stage: 'Build' }) })).toBeTruthy();
    expect(within(bar()).queryByRole('button', { name: en('stageBar.moveTo', { stage: 'Handover' }) })).toBeNull();
    expect(within(bar()).queryByRole('button', { name: en('stageBar.moveTo', { stage: 'Design' }) })).toBeNull();
  });

  it('moves the Project with the version it was read at, and shows the answer', async () => {
    const moved = detail({
      currentStage: { id: STAGE_BUILD, name: 'Build', color: '#f59e0b', deadlineOn: null, overdue: false },
      version: 4,
    });
    postSpy.mockResolvedValue({ data: { project: moved, entry: {}, createdTaskIds: [], notes: [] } });
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.moveTo', { stage: 'Build' }) }));
    expect(postSpy).toHaveBeenCalledWith(`${DETAIL_PATH}/move`, { toStageId: STAGE_BUILD, version: 3 });
    await waitFor(() =>
      expect(within(bar()).getByRole('button', { name: en('stageBar.moveTo', { stage: 'Handover' }) })).toBeTruthy(),
    );
    expect(within(bar()).queryByRole('button', { name: en('stageBar.moveTo', { stage: 'Build' }) })).toBeNull();
  });

  it('offers "Close as completed" only where the current Stage permits it', async () => {
    await renderPage();
    expect(within(bar()).queryByRole('button', { name: en('stageBar.complete') })).toBeNull();
    expect(within(bar()).getByRole('button', { name: en('stageBar.lose') })).toBeTruthy();
  });

  it('completes the Project from a Stage that permits it, without a window when there is nothing to ask', async () => {
    current = detail({
      currentStage: { id: STAGE_HANDOVER, name: 'Handover', color: '#10b981', deadlineOn: null, overdue: false },
    });
    postSpy.mockResolvedValue({
      data: { ...current, state: 'completed', closedAt: '2026-10-26T10:00:00.000Z', version: 4 },
    });
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.complete') }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledWith(`${DETAIL_PATH}/close`, { outcome: 'completed', version: 3 }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await within(bar()).findByRole('button', { name: en('stageBar.reopen') })).toBeTruthy();
  });

  it('will not close a Project as lost without a loss reason, and sends the several chosen in list order', async () => {
    postSpy.mockResolvedValue({ data: { ...current, state: 'lost', closedAt: '2026-10-26T10:00:00.000Z', version: 4 } });
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const group = await within(dialog).findByRole('group', { name: new RegExp(en('close.reasons')) });
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    expect(within(dialog).getByText(en('close.reasonRequired'))).toBeTruthy();
    // The first reason takes the focus, so the error is where the keyboard is.
    expect(within(group).getByRole('checkbox', { name: 'Price' })).toHaveFocus();
    expect(postSpy).not.toHaveBeenCalled();

    await userEvent.click(within(group).getByRole('checkbox', { name: 'Chose a competitor' }));
    await userEvent.click(within(group).getByRole('checkbox', { name: 'Price' }));
    await userEvent.type(within(dialog).getByLabelText(en('close.comment')), 'Over budget');
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    expect(postSpy).toHaveBeenCalledWith(`${DETAIL_PATH}/close`, {
      outcome: 'lost',
      lossReasonIds: [REASON_PRICE, LOSS_REASONS[1]!.id],
      comment: 'Over budget',
      version: 3,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('completing asks for a win reason once one is active, and sends the chosen ones', async () => {
    current = detail({
      currentStage: { id: STAGE_HANDOVER, name: 'Handover', color: '#10b981', deadlineOn: null, overdue: false },
    });
    winReasons = WIN_REASONS;
    postSpy.mockResolvedValue({ data: { ...current, state: 'completed', closedAt: '2026-10-26T10:00:00.000Z', version: 4 } });
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.complete') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.titleCompleted') });
    const group = await within(dialog).findByRole('group', { name: new RegExp(en('close.winReasons')) });
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirmCompleted') }));
    expect(within(dialog).getByText(en('close.winReasonRequired'))).toBeTruthy();
    expect(postSpy).not.toHaveBeenCalled();
    await userEvent.click(within(group).getByRole('checkbox', { name: 'Fast delivery' }));
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirmCompleted') }));
    expect(postSpy).toHaveBeenCalledWith(`${DETAIL_PATH}/close`, {
      outcome: 'completed',
      winReasonIds: [WIN_REASON_SPEED],
      version: 3,
    });
    // No reminder: no Organization role is active.
    expect(within(dialog).queryByText(en('close.reminder.title'))).toBeNull();
  });

  it('while an Organization role is active, reminds of the Organizations with their roles and never blocks', async () => {
    current = detail({
      currentStage: { id: STAGE_HANDOVER, name: 'Handover', color: '#10b981', deadlineOn: null, overdue: false },
      organizations: [
        { id: '00000000-0000-4000-8000-0000000000b1', name: 'Acme', role: { id: ORGANIZATION_ROLES[1]!.id, name: 'Installer', archived: false } },
        { id: '00000000-0000-4000-8000-0000000000b2', name: 'Beta', role: null },
      ],
    });
    organizationRoles = ORGANIZATION_ROLES;
    postSpy.mockResolvedValue({ data: { ...current, state: 'completed', closedAt: '2026-10-26T10:00:00.000Z', version: 4 } });
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.complete') }));
    // No win reason to choose, yet the window opens to remind.
    const dialog = await screen.findByRole('dialog', { name: en('close.titleCompleted') });
    const reminder = await within(dialog).findByRole('region', { name: en('close.reminder.title') });
    expect(within(reminder).getByText('Installer')).toBeTruthy();
    expect(within(reminder).getByText(en('organizations.noRole'))).toBeTruthy();
    expect(within(reminder).getByRole('link', { name: en('close.reminder.link') })).toBeTruthy();
    const confirm = within(dialog).getByRole('button', { name: en('close.confirmCompleted') });
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    expect(postSpy).toHaveBeenCalledWith(`${DETAIL_PATH}/close`, { outcome: 'completed', version: 3 });
  });

  it('says No organization in the reminder of a Project without one', async () => {
    current = detail({ organizations: [] });
    organizationRoles = ORGANIZATION_ROLES;
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const reminder = await within(dialog).findByRole('region', { name: en('close.reminder.title') });
    expect(within(reminder).getByText(en('close.reminder.none'))).toBeTruthy();
  });

  it('reasons that fail to load are said, and the server decides', async () => {
    current = detail({
      currentStage: { id: STAGE_HANDOVER, name: 'Handover', color: '#10b981', deadlineOn: null, overdue: false },
    });
    const listed = getSpy.getMockImplementation()!;
    getSpy.mockImplementation((path: string) =>
      path === '/api/v1/admin/projects/win-reasons?active=true' ? Promise.reject(new Error('down')) : listed(path),
    );
    postSpy.mockRejectedValueOnce(
      new ApiError(422, { error: { code: 'PROJECT_WIN_REASON_REQUIRED', message: 'Choose at least one win reason to complete the project.' } }),
    );
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.complete') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.titleCompleted') });
    expect(await within(dialog).findByText(en('close.winReasonsError'))).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirmCompleted') }));
    expect(postSpy).toHaveBeenCalledWith(`${DETAIL_PATH}/close`, { outcome: 'completed', version: 3 });
    expect(await within(dialog).findByText('Choose at least one win reason to complete the project.')).toBeTruthy();
  });

  it('a reason archived meanwhile is read again, taken out and named; the other choices stay', async () => {
    current = detail({
      currentStage: { id: STAGE_HANDOVER, name: 'Handover', color: '#10b981', deadlineOn: null, overdue: false },
    });
    winReasons = WIN_REASONS;
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.complete') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.titleCompleted') });
    const group = await within(dialog).findByRole('group', { name: new RegExp(en('close.winReasons')) });
    await userEvent.click(within(group).getByRole('checkbox', { name: 'Best price' }));
    await userEvent.click(within(group).getByRole('checkbox', { name: 'Fast delivery' }));
    winReasons = WIN_REASONS.filter((reason) => reason.id !== WIN_REASON_SPEED);
    postSpy.mockRejectedValueOnce(
      new ApiError(422, { error: { code: 'PROJECT_WIN_REASON_INVALID', message: 'Choose a win reason from the list.' } }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirmCompleted') }));
    expect(await within(dialog).findByText(en('close.reasonArchived', { names: 'Fast delivery' }))).toBeTruthy();
    await waitFor(() => expect(within(group).queryByRole('checkbox', { name: 'Fast delivery' })).toBeNull());
    expect(within(group).getByRole('checkbox', { name: 'Best price' })).toBeChecked();
  });

  it('a conflict says so and reads the Project again; the next close is held to the version read', async () => {
    postSpy.mockRejectedValueOnce(
      new ApiError(409, { error: { code: 'PROJECT_CHANGED', message: 'The project has changed.' } }),
    );
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const group = await within(dialog).findByRole('group', { name: new RegExp(en('close.reasons')) });
    await userEvent.click(within(group).getByRole('checkbox', { name: 'Price' }));
    current = detail({ version: 7 });
    const readsBefore = getSpy.mock.calls.filter(([path]) => path === DETAIL_PATH).length;
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    expect(postSpy).toHaveBeenLastCalledWith(`${DETAIL_PATH}/close`, { outcome: 'lost', lossReasonIds: [REASON_PRICE], version: 3 });
    expect(await within(dialog).findByText(en('close.changed'))).toBeTruthy();
    await waitFor(() => expect(getSpy.mock.calls.filter(([path]) => path === DETAIL_PATH).length).toBe(readsBefore + 1));
    // The choice made stays; the next close is held to the version now on screen.
    expect(within(group).getByRole('checkbox', { name: 'Price' })).toBeChecked();
    postSpy.mockResolvedValueOnce({ data: { ...current, state: 'lost', closedAt: '2026-10-26T10:00:00.000Z', version: 8 } });
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    expect(postSpy).toHaveBeenLastCalledWith(`${DETAIL_PATH}/close`, { outcome: 'lost', lossReasonIds: [REASON_PRICE], version: 7 });
  });

  it('shows every reason a closed Project was closed for', async () => {
    current = detail({
      state: 'lost',
      closedAt: '2026-10-25T10:00:00.000Z',
      lostStageId: STAGE_DESIGN,
      lossReason: { id: REASON_PRICE, name: 'Price' },
      lossReasons: [
        { id: REASON_PRICE, name: 'Price' },
        { id: LOSS_REASONS[1]!.id, name: 'Chose a competitor' },
      ],
    });
    await renderPage();
    expect(within(bar()).getByText(en('stageBar.lossReason', { reason: 'Price, Chose a competitor' }))).toBeTruthy();
  });

  it('reopens a closed Project', async () => {
    current = detail({ state: 'lost', closedAt: '2026-10-25T10:00:00.000Z', lostStageId: STAGE_DESIGN });
    postSpy.mockResolvedValue({ data: detail({ version: 5 }) });
    await renderPage();
    expect(within(bar()).queryByRole('button', { name: en('stageBar.lose') })).toBeNull();
    expect(within(bar()).queryByRole('button', { name: en('stageBar.moveTo', { stage: 'Build' }) })).toBeNull();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.reopen') }));
    expect(postSpy).toHaveBeenCalledWith(`${DETAIL_PATH}/reopen`, { version: 3 });
    expect(await within(bar()).findByRole('button', { name: en('stageBar.lose') })).toBeTruthy();
  });

  it('shows a 409 in the server words and reads the Project again', async () => {
    postSpy.mockRejectedValue(
      new ApiError(409, {
        error: {
          code: 'PROJECT_CHANGED',
          message: 'Someone else changed this project in the meantime. Reload it and try again.',
        },
      }),
    );
    await renderPage();
    const readsBefore = getSpy.mock.calls.filter(([path]) => path === DETAIL_PATH).length;
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.moveTo', { stage: 'Build' }) }));
    expect(
      await within(bar()).findByText('Someone else changed this project in the meantime. Reload it and try again.'),
    ).toBeTruthy();
    await waitFor(() =>
      expect(getSpy.mock.calls.filter(([path]) => path === DETAIL_PATH).length).toBe(readsBefore + 1),
    );
  });

  it("shows a guard's refusal with the guard's own reason", async () => {
    postSpy.mockRejectedValue(
      new ApiError(409, {
        error: {
          code: 'PROJECT_GUARD_REFUSED',
          message: 'A signed contract is required first.',
          details: { reason: 'A signed contract is required first.' },
        },
      }),
    );
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.moveTo', { stage: 'Build' }) }));
    expect(await within(bar()).findByText('A signed contract is required first.')).toBeTruthy();
  });

  it('is a picture without the right to write: Stages, no buttons', async () => {
    current = detail({ permissions: { canWrite: false, canConfigure: false } });
    await renderPage({ permissions: ['projects:read'] });
    expect(within(bar()).getByText('Build')).toBeTruthy();
    expect(within(bar()).queryAllByRole('button')).toHaveLength(0);
    expect(within(bar()).getByText(en('stageBar.readOnly'))).toBeTruthy();
  });
});

describe('ProjectDetail — the tabs', () => {
  it('opens on Overview with the description and the members by Role', async () => {
    await renderPage();
    const panel = await screen.findByRole('tabpanel');
    expect(await within(panel).findByText('Racking and lighting for the new hall.')).toBeTruthy();
    expect(within(panel).getByText('Project Manager')).toBeTruthy();
    expect(within(panel).getByText('Anna Nowak')).toBeTruthy();
  });

  it('warns on the Stages tab about a Stage no move reaches', async () => {
    current = detail({ moves: [], unreachableStageIds: [STAGE_BUILD, STAGE_HANDOVER] });
    await renderPage({ search: '?tab=stages' });
    const panel = await screen.findByRole('tabpanel');
    expect(
      await within(panel).findByText(en('editor.unreachable', { stages: 'Build, Handover' })),
    ).toBeTruthy();
  });

  it('saves a Stage edited on the Stages tab', async () => {
    patchSpy.mockResolvedValue({ data: stage({ id: STAGE_BUILD, name: 'Build out', position: 1 }) });
    await renderPage({ search: '?tab=stages' });
    const panel = await screen.findByRole('tabpanel');
    await userEvent.click(await within(panel).findByRole('button', { name: en('editor.edit', { position: 2 }) }));
    const name = await within(panel).findByLabelText(en('stage.name', { position: 2 }));
    await userEvent.clear(name);
    await userEvent.type(name, 'Build out');
    await userEvent.click(within(panel).getByRole('button', { name: en('editor.save', { position: 2 }) }));
    await waitFor(() => expect(patchSpy).toHaveBeenCalledTimes(1));
    const [path, body] = patchSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(path).toBe(`${DETAIL_PATH}/stages/${STAGE_BUILD}`);
    expect(body).toMatchObject({ name: 'Build out' });
  });

  it('sets a Stage deadline by hand, sending that alone (User Story 8)', async () => {
    patchSpy.mockResolvedValue({ data: stage({ id: STAGE_DESIGN, name: 'Design', position: 0 }) });
    await renderPage({ search: '?tab=stages' });
    const panel = await screen.findByRole('tabpanel');
    await userEvent.click(await within(panel).findByRole('button', { name: en('editor.edit', { position: 1 }) }));
    const field = (await within(panel).findByLabelText(en('editor.deadlineField', { position: 1 }))) as HTMLInputElement;
    // A computed deadline is shown, not held in the field: empty means "start + planned days".
    expect(field.value).toBe('');
    expect(within(panel).getAllByText(en('editor.deadlineFieldHint'))).toHaveLength(1);
    fireEvent.change(field, { target: { value: '11/30/2026' } });
    await userEvent.click(within(panel).getByRole('button', { name: en('editor.save', { position: 1 }) }));
    await waitFor(() => expect(patchSpy).toHaveBeenCalledTimes(1));
    const [path, body] = patchSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(path).toBe(`${DETAIL_PATH}/stages/${STAGE_DESIGN}`);
    // The deadline alone among the Stage's attributes, with the Stage's version as read (issue #449).
    expect(body).toEqual({ deadlineOn: '2026-11-30', version: 1 });
  });

  it('clears a deadline set by hand, so it is counted from the start again', async () => {
    current = detail({
      stages: [
        stage({ id: STAGE_DESIGN, name: 'Design', position: 0, startedOn: '2026-10-20', deadlineOn: '2026-11-30', deadlineManual: true }),
        stage({ id: STAGE_BUILD, name: 'Build', position: 1 }),
      ],
    });
    patchSpy.mockResolvedValue({ data: stage({ id: STAGE_DESIGN, name: 'Design', position: 0 }) });
    await renderPage({ search: '?tab=stages' });
    const panel = await screen.findByRole('tabpanel');
    await userEvent.click(await within(panel).findByRole('button', { name: en('editor.edit', { position: 1 }) }));
    // The kit's DateInput (#1881): the deadline shown in the admin UI language, cleared as typed.
    const field = (await within(panel).findByRole('textbox', { name: en('editor.deadlineField', { position: 1 }) })) as HTMLInputElement;
    expect(field.value).toBe('11/30/2026');
    await userEvent.clear(field);
    await userEvent.click(within(panel).getByRole('button', { name: en('editor.save', { position: 1 }) }));
    await waitFor(() => expect(patchSpy).toHaveBeenCalledTimes(1));
    expect((patchSpy.mock.calls[0] as [string, Record<string, unknown>])[1]).toEqual({ deadlineOn: null, version: 1 });
  });

  it('says on the Stage bar when the current deadline was set by hand', async () => {
    current = detail({
      currentStage: { id: STAGE_DESIGN, name: 'Design', color: '#3b82f6', deadlineOn: '2026-11-30', overdue: false },
      stages: [
        stage({ id: STAGE_DESIGN, name: 'Design', position: 0, startedOn: '2026-10-20', deadlineOn: '2026-11-30', deadlineManual: true }),
        stage({ id: STAGE_BUILD, name: 'Build', position: 1 }),
      ],
    });
    await renderPage();
    expect(within(bar()).getByText(new RegExp(en('stageBar.deadlineManualNote')))).toBeTruthy();
  });

  it('lists the Stage history on its tab', async () => {
    getSpy.mockImplementation((path: string) => {
      if (path === DETAIL_PATH) return Promise.resolve({ data: current });
      if (path === `${DETAIL_PATH}/stage-history`) {
        return Promise.resolve({
          data: [
            {
              id: '00000000-0000-4000-8000-000000000a91',
              kind: 'enter',
              fromStageId: null,
              toStageId: STAGE_DESIGN,
              fromStageName: null,
              toStageName: 'Design',
              notes: [],
              actor: { id: '00000000-0000-4000-8000-000000000c01', name: 'Anna Nowak' },
              at: '2026-10-20T10:00:00.000Z',
            },
          ],
        });
      }
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
    await renderPage({ search: '?tab=stage-history' });
    const panel = await screen.findByRole('tabpanel');
    expect(await within(panel).findByText(en('history.kind.enter', { to: 'Design' }))).toBeTruthy();
  });
});

describe('ProjectDetail — the closing window, focus and states (223 fix round)', () => {
  const HANDOVER = { id: STAGE_HANDOVER, name: 'Handover', color: '#10b981', deadlineOn: null, overdue: false };
  const organizationsHeading = (): HTMLElement | null => document.getElementById(`project-organizations-${PROJECT_ID}`);

  /** A GET of `path` held until the test settles it. */
  function holdGet(path: string): { resolve: (data: unknown) => void; reject: (error: unknown) => void } {
    const listed = getSpy.getMockImplementation()!;
    let resolve!: (data: unknown) => void;
    let reject!: (error: unknown) => void;
    const held = new Promise((ok, fail) => {
      resolve = (data): void => ok({ data });
      reject = fail;
    });
    getSpy.mockImplementation((asked: string) => (asked === path ? held : listed(asked)));
    return { resolve, reject };
  }

  it.each([
    ['the Overview tab already open', ''],
    ['another tab open', '?tab=stages'],
  ])('the reminder link closes the window, scrolls to the Organizations and focuses their heading — %s', async (_, search) => {
    organizationRoles = ORGANIZATION_ROLES;
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    await renderPage({ search });
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const reminder = await within(dialog).findByRole('region', { name: en('close.reminder.title') });
    await userEvent.click(within(reminder).getByRole('link', { name: en('close.reminder.link') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(organizationsHeading()));
    expect(scrolled.mock.contexts).toContain(organizationsHeading());
    scrolled.mockRestore();
  });

  it('Escape and Cancel on the completing window return focus to the button that opened it', async () => {
    current = detail({ currentStage: HANDOVER });
    winReasons = WIN_REASONS;
    const reads = holdGet('/api/v1/admin/projects/win-reasons?active=true');
    await renderPage();
    const complete = within(bar()).getByRole('button', { name: en('stageBar.complete') });
    await userEvent.click(complete);
    // The button is disabled during the reads; a browser then moves focus to the body (jsdom does not).
    expect(complete).toBeDisabled();
    complete.blur();
    reads.resolve(WIN_REASONS);
    let dialog = await screen.findByRole('dialog', { name: en('close.titleCompleted') });
    await within(dialog).findByRole('group', { name: new RegExp(en('close.winReasons')) });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(complete);
    await userEvent.click(complete);
    dialog = await screen.findByRole('dialog', { name: en('close.titleCompleted') });
    await userEvent.click(within(dialog).getByRole('button', { name: core('common.action.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(complete);
  });

  it('the lost window starts at the top, not on Comment, and moves to the first reason when the list arrives', async () => {
    const reasons = holdGet('/api/v1/admin/projects/loss-reasons?active=true');
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const comment = within(dialog).getByLabelText(en('close.comment'));
    expect(document.activeElement).not.toBe(comment);
    expect(dialog.contains(document.activeElement)).toBe(true);
    reasons.resolve(LOSS_REASONS);
    const first = await within(dialog).findByRole('checkbox', { name: 'Price' });
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it('a list that arrives after the user started typing leaves the focus where it is', async () => {
    const reasons = holdGet('/api/v1/admin/projects/loss-reasons?active=true');
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const comment = within(dialog).getByLabelText(en('close.comment'));
    await userEvent.type(comment, 'Budget');
    reasons.resolve(LOSS_REASONS);
    await within(dialog).findByRole('checkbox', { name: 'Price' });
    expect(document.activeElement).toBe(comment);
  });

  it('a lost close waits for the reasons: the confirm is disabled while they load', async () => {
    const reasons = holdGet('/api/v1/admin/projects/loss-reasons?active=true');
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const confirm = within(dialog).getByRole('button', { name: en('close.confirm') });
    expect(confirm).toBeDisabled();
    await userEvent.click(confirm);
    expect(postSpy).not.toHaveBeenCalled();
    reasons.resolve(LOSS_REASONS);
    await within(dialog).findByRole('checkbox', { name: 'Price' });
    expect(within(dialog).getByRole('button', { name: en('close.confirm') })).toBeEnabled();
  });

  it('reasons that failed to load offer Try again; a lost close cannot be sent without them', async () => {
    const listed = getSpy.getMockImplementation()!;
    let fail = true;
    getSpy.mockImplementation((path: string) =>
      path === '/api/v1/admin/projects/loss-reasons?active=true' && fail ? Promise.reject(new Error('down')) : listed(path),
    );
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    expect(await within(dialog).findByText(en('close.reasonsError'))).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: en('close.confirm') })).toBeDisabled();
    fail = false;
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.retryReasons') }));
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Price' }));
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    expect(postSpy).toHaveBeenCalledWith(`${DETAIL_PATH}/close`, { outcome: 'lost', lossReasonIds: [REASON_PRICE], version: 3 });
  });

  it('win reasons that failed to load offer Try again too; completing may still be sent', async () => {
    current = detail({ currentStage: HANDOVER });
    const listed = getSpy.getMockImplementation()!;
    getSpy.mockImplementation((path: string) =>
      path === '/api/v1/admin/projects/win-reasons?active=true' ? Promise.reject(new Error('down')) : listed(path),
    );
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.complete') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.titleCompleted') });
    expect(await within(dialog).findByText(en('close.winReasonsError'))).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: en('close.retryReasons') })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: en('close.confirmCompleted') })).toBeEnabled();
  });

  it('says so when no loss reason is active at all, instead of a refusal nobody explains', async () => {
    const listed = getSpy.getMockImplementation()!;
    getSpy.mockImplementation((path: string) =>
      path === '/api/v1/admin/projects/loss-reasons?active=true' ? Promise.resolve({ data: [] }) : listed(path),
    );
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    expect(await within(dialog).findByText(en('close.noLossReasons'))).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: en('close.confirm') })).toBeDisabled();
  });

  it('the missing reason is tied to the group and its first checkbox, says the requirement in words, and takes the focus', async () => {
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const group = await within(dialog).findByRole('group', { name: new RegExp(en('close.reasons')) });
    expect(group).toHaveAccessibleDescription(new RegExp(en('close.reasonsRequiredHint')));
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    const first = within(group).getByRole('checkbox', { name: 'Price' });
    await waitFor(() => expect(document.activeElement).toBe(first));
    expect(first).toHaveAttribute('aria-invalid', 'true');
    expect(first).toHaveAccessibleDescription(new RegExp(en('close.reasonRequired')));
    expect(group).toHaveAccessibleDescription(new RegExp(en('close.reasonRequired')));
  });

  it('completing with the reminder only: a win reason added meanwhile is read again, shown, said and focused', async () => {
    current = detail({ currentStage: HANDOVER });
    organizationRoles = ORGANIZATION_ROLES;
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.complete') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.titleCompleted') });
    await within(dialog).findByRole('region', { name: en('close.reminder.title') });
    expect(within(dialog).queryByRole('group')).toBeNull();
    winReasons = WIN_REASONS;
    postSpy.mockRejectedValueOnce(
      new ApiError(422, { error: { code: 'PROJECT_WIN_REASON_REQUIRED', message: 'Choose at least one win reason to complete the project.' } }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirmCompleted') }));
    const group = await within(dialog).findByRole('group', { name: new RegExp(en('close.winReasons')) });
    expect(within(dialog).getByText(en('close.winReasonNowRequired'))).toBeTruthy();
    const first = within(group).getByRole('checkbox', { name: 'Best price' });
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it('a conflict whose re-read fails says what happened, not that the project was read again', async () => {
    postSpy.mockRejectedValueOnce(new ApiError(409, { error: { code: 'PROJECT_CHANGED', message: 'The project has changed.' } }));
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Price' }));
    const listed = getSpy.getMockImplementation()!;
    getSpy.mockImplementation((path: string) => (path === DETAIL_PATH ? Promise.reject(new Error('down')) : listed(path)));
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    expect(await within(dialog).findByText(en('close.changedReadFailed'))).toBeTruthy();
    expect(within(dialog).queryByText(en('close.changed'))).toBeNull();
  });

  it('a project somebody else closed meanwhile is said, and the window no longer offers the confirm', async () => {
    postSpy.mockRejectedValueOnce(new ApiError(409, { error: { code: 'PROJECT_CHANGED', message: 'The project has changed.' } }));
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Price' }));
    current = detail({ state: 'completed', closedAt: '2026-10-26T10:00:00.000Z', version: 9 });
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    expect(await within(dialog).findByText(en('close.closedElsewhere'))).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: en('close.confirm') })).toBeNull();
  });

  /** A close request held until the test settles it. */
  function holdClose(): { reject: (error: unknown) => void } {
    let reject!: (error: unknown) => void;
    postSpy.mockImplementationOnce(() => new Promise((_, fail) => (reject = fail)));
    return { reject: (error): void => reject(error) };
  }

  it.each([
    ['a request that failed', (): unknown => new Error('down'), en('stageBar.error')],
    ['a refusal of the server', (): unknown => new ApiError(409, { error: { code: 'PROJECT_STAGE_GATE_OPEN_TASKS', message: 'Open tasks hold the stage.' } }), 'Open tasks hold the stage.'],
    ['a conflict, read again', (): unknown => new ApiError(409, { error: { code: 'PROJECT_CHANGED', message: 'The project has changed.' } }), en('close.changed')],
  ])('after %s the focus is on the message in the window, not on the page behind it', async (_, failure, said) => {
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Price' }));
    const held = holdClose();
    const confirm = within(dialog).getByRole('button', { name: en('close.confirm') });
    await userEvent.click(confirm);
    // The confirm is disabled while the close runs; a browser then moves focus to the body (jsdom does not).
    expect(confirm).toBeDisabled();
    confirm.blur();
    held.reject(failure());
    const message = (await within(dialog).findByText(said)).closest('[role="alert"]') as HTMLElement;
    expect(message).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(message));
    expect(message).toHaveAttribute('tabindex', '-1');
  });

  it('a reason missing on confirm still takes the focus to the first reason, not to a message', async () => {
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    const first = await within(dialog).findByRole('checkbox', { name: 'Price' });
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it('a project merged into another meanwhile is said in its own words, and the window offers no confirm', async () => {
    postSpy.mockRejectedValueOnce(new ApiError(409, { error: { code: 'PROJECT_CHANGED', message: 'The project has changed.' } }));
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Price' }));
    current = detail({ mergedIntoProjectId: '00000000-0000-4000-8000-0000000000ff', version: 9 });
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    const said = await within(dialog).findByText(en('close.mergedElsewhere'));
    expect(within(dialog).queryByRole('button', { name: en('close.confirm') })).toBeNull();
    expect(within(dialog).queryByText(en('close.changed'))).toBeNull();
    expect(within(dialog).queryByText(en('close.closedElsewhere'))).toBeNull();
    await waitFor(() => expect(dialog.contains(document.activeElement) && said.closest('[tabindex="-1"]')?.contains(document.activeElement)).toBe(true));
  });

  it.each([
    [
      'Escape',
      async (): Promise<void> => {
        await userEvent.keyboard('{Escape}');
      },
    ],
    [
      'Cancel',
      async (): Promise<void> => {
        await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: core('common.action.cancel') }));
      },
    ],
  ])('closed elsewhere: only the explanation is shown, and %s leaves the focus on the Stage bar heading', async (_, leave) => {
    postSpy.mockRejectedValueOnce(new ApiError(409, { error: { code: 'PROJECT_MOVE_NOT_PERMITTED', message: 'The move is not allowed.' } }));
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Price' }));
    current = detail({ state: 'completed', closedAt: '2026-10-26T10:00:00.000Z', version: 9 });
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.confirm') }));
    const said = await within(dialog).findByText(en('close.closedElsewhere'));
    await waitFor(() => expect(within(dialog).queryByText('The move is not allowed.')).toBeNull());
    await waitFor(() => expect(said.closest('[tabindex="-1"]')?.contains(document.activeElement)).toBe(true));
    await leave();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(within(bar()).getByRole('heading', { name: en('stageBar.heading') }));
  });

  it('a Try again that fails keeps the focus on Try again; a list that arrives moves it to the first reason', async () => {
    const listed = getSpy.getMockImplementation()!;
    let fail = true;
    getSpy.mockImplementation((path: string) =>
      path === '/api/v1/admin/projects/loss-reasons?active=true' && fail ? Promise.reject(new Error('down')) : listed(path),
    );
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    await userEvent.click(await within(dialog).findByRole('button', { name: en('close.retryReasons') }));
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).queryByRole('button', { name: en('close.retryReasons') })));
    expect(document.activeElement).not.toBe(document.body);
    fail = false;
    await userEvent.click(within(dialog).getByRole('button', { name: en('close.retryReasons') }));
    const first = await within(dialog).findByRole('checkbox', { name: 'Price' });
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
    ['Shift', { shiftKey: true }],
    ['middle', { button: 1 }],
  ])('a %s click on the reminder link opens another tab: the window and its draft stay', async (_, init) => {
    organizationRoles = ORGANIZATION_ROLES;
    await renderPage();
    await userEvent.click(within(bar()).getByRole('button', { name: en('stageBar.lose') }));
    const dialog = await screen.findByRole('dialog', { name: en('close.title') });
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Price' }));
    await userEvent.type(within(dialog).getByLabelText(en('close.comment')), 'Budget');
    const reminder = await within(dialog).findByRole('region', { name: en('close.reminder.title') });
    fireEvent.click(within(reminder).getByRole('link', { name: en('close.reminder.link') }), init);
    expect(screen.getByRole('dialog', { name: en('close.title') })).toBe(dialog);
    expect(within(dialog).getByRole('checkbox', { name: 'Price' })).toBeChecked();
    expect(within(dialog).getByLabelText(en('close.comment'))).toHaveValue('Budget');
  });
});
