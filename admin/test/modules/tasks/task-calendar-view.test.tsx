import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SavedListView, TaskCalendar as TaskCalendarAnswer, TaskCalendarItem } from '@endora-commerce/contracts';
import { setMobileViewport } from '../../setup';
import { ME_ID, core, en, renderTasks, taskSummary, workflow } from './tasks-fixtures';

/**
 * The calendar on *Tasks* and *My tasks* (`specs/226-department-tasks/` User
 * Story 4, research R10; T216): the third view of the switch, remembered per
 * screen when it is chosen there — and only then. A view in the address wins
 * and saves nothing, a count opens the list and saves nothing, and the
 * screen's filters and saved views apply to the calendar as to the list.
 */

const getSpy = vi.fn();
const patchSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
  actual.apiClient.patch = ((...args: unknown[]) => patchSpy(...args)) as typeof actual.apiClient.patch;
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: vi.fn(),
      put: vi.fn(),
      patch: (...args: unknown[]) => patchSpy(...args),
      delete: vi.fn(),
    },
  };
});

const { TasksPage } = await import('../../../../packages/modules/tasks/src/admin/pages/TasksPage');
const { MyTasksPage } = await import('../../../../packages/modules/tasks/src/admin/pages/MyTasksPage');

const BASE = '/api/v1/admin/tasks';
const CALENDAR_PATH = `${BASE}/calendar`;
const PREFERENCES_PATH = '/api/v1/admin/me/preferences';

const SAVED_VIEW: SavedListView = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Urgent installs',
  shared: false,
  ownerAdminUserId: ME_ID,
  ownedByCaller: true,
  canModify: true,
  filters: { status: ['in_progress'], q: 'rack' },
  sort: null,
};

/** Five tasks on Wednesday 21 May 2031. */
const BUSY_DAY: TaskCalendarItem[] = [1, 2, 3, 4, 5].map((index) => ({
  ...taskSummary({
    id: `00000000-0000-4000-8000-00000000d00${index}`,
    number: `TSK-00010${index}`,
    title: `Busy task ${index}`,
    dueOn: '2031-05-21',
    context: null,
  }),
  dueTime: null,
}));

let items: TaskCalendarItem[] = [];

/** The calendar as the server answers it: the range asked for, or — asked by view — the week of its today. */
function calendarAnswer(query: URLSearchParams): TaskCalendarAnswer {
  return {
    timeZone: 'Europe/Warsaw',
    today: '2031-05-14',
    from: query.get('from') ?? '2031-05-12',
    to: query.get('to') ?? '2031-05-18',
    items,
    truncated: false,
    counts: { undated: 2, overdueBefore: 1 },
  };
}

beforeEach(() => {
  setMobileViewport(false);
  items = [];
  getSpy.mockReset();
  patchSpy.mockReset();
  getSpy.mockImplementation((path: string) => {
    const query = new URLSearchParams(path.split('?')[1] ?? '');
    if (path.startsWith(CALENDAR_PATH)) return Promise.resolve({ data: calendarAnswer(query) });
    if (path === `${BASE}/workflow`) return Promise.resolve({ data: workflow() });
    if (path.startsWith(`${BASE}/list-views`) || path.startsWith(`${BASE}/mine/list-views`)) {
      return Promise.resolve({ data: [SAVED_VIEW] });
    }
    if (path === `${BASE}/me/digest`) return Promise.resolve({ data: null });
    if (path.startsWith(`${BASE}/priorities`)) return Promise.resolve({ data: [] });
    if (path.startsWith(`${BASE}/tags`)) return Promise.resolve({ data: [] });
    if (path.startsWith(`${BASE}/custom-field-filters`)) return Promise.resolve({ data: [] });
    if (path.startsWith(`${BASE}/mine`)) return Promise.resolve({ data: [taskSummary({ title: 'From the list' })] });
    if (path === BASE || path.startsWith(`${BASE}?`)) {
      return Promise.resolve({ items: [taskSummary({ title: 'From the list' })], nextCursor: null });
    }
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
  patchSpy.mockImplementation((path: string, body: unknown) =>
    path === PREFERENCES_PATH ? Promise.resolve({ data: body }) : Promise.reject(new Error(`unexpected PATCH ${path}`)),
  );
});

function reads(prefix: string): URLSearchParams[] {
  return getSpy.mock.calls
    .map(([path]) => path as string)
    .filter((path) => path === prefix || path.startsWith(`${prefix}?`))
    .map((path) => new URLSearchParams(path.split('?')[1] ?? ''));
}

function lastCalendarRead(): URLSearchParams | undefined {
  return reads(CALENDAR_PATH).at(-1);
}

function viewButton(name: 'list' | 'board' | 'calendar'): HTMLElement {
  return within(screen.getByRole('group', { name: core('common.viewMode.label') })).getByRole('button', {
    name: core(`common.viewMode.${name}`),
  });
}

function savedViewModes(): unknown[] {
  return patchSpy.mock.calls.filter(([path]) => path === PREFERENCES_PATH).map(([, body]) => body);
}

function plural(key: string, count: number): string {
  return en(`${key}.${count === 1 ? 'one' : 'other'}`, { count });
}

describe('the calendar on Tasks', () => {
  it('is remembered for this screen only when it is chosen on the switch', async () => {
    renderTasks(<TasksPage />, { path: '/tasks', pattern: '/tasks', preferences: { listViewModes: {} } });
    await screen.findByText('From the list');
    await userEvent.click(viewButton('calendar'));
    await waitFor(() => expect(lastCalendarRead()?.get('view')).toBe('week'));
    expect(savedViewModes()).toEqual([{ listViewModes: { tasks: 'calendar' } }]);
    expect(viewButton('calendar')).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the week a link names, and saves nothing', async () => {
    renderTasks(<TasksPage />, {
      path: '/tasks?view=week&date=2031-05-14',
      pattern: '/tasks',
      preferences: { listViewModes: { tasks: 'list' } },
    });
    await waitFor(() => expect(lastCalendarRead()?.get('from')).toBe('2031-05-12'));
    expect(lastCalendarRead()?.get('to')).toBe('2031-05-18');
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(reads(BASE)).toHaveLength(0);
    expect(savedViewModes()).toEqual([]);
  });

  it('opens a count as the list of exactly those tasks, and saves nothing', async () => {
    renderTasks(<TasksPage />, { path: '/tasks', pattern: '/tasks', preferences: { listViewModes: { tasks: 'calendar' } } });
    await userEvent.click(await screen.findByRole('link', { name: plural('calendar.counts.undated', 2) }));
    expect(await screen.findByText('From the list')).toBeInTheDocument();
    const list = reads(BASE).at(-1)!;
    expect(list.getAll('statusCategory')).toEqual(['open']);
    expect(list.get('noDueDate')).toBe('true');
    expect(viewButton('list')).toHaveAttribute('aria-pressed', 'true');
    expect(savedViewModes()).toEqual([]);
  });

  it('applies the address’s filters and a saved view to the calendar, staying on the same week', async () => {
    renderTasks(<TasksPage />, {
      path: '/tasks?view=week&date=2031-05-14&assignee=me',
      pattern: '/tasks',
      preferences: { listViewModes: {} },
    });
    await waitFor(() => expect(lastCalendarRead()?.getAll('assignee')).toEqual(['me']));
    await screen.findByRole('option', { name: SAVED_VIEW.name });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: core('savedViews.label') }), SAVED_VIEW.id);
    await waitFor(() => expect(lastCalendarRead()?.getAll('status')).toEqual(['in_progress']));
    expect(lastCalendarRead()?.get('q')).toBe('rack');
    expect(lastCalendarRead()?.get('from')).toBe('2031-05-12');
    expect(reads(BASE)).toHaveLength(0);
  });

  it('opens the week of a day from its “+2 more” in the month', async () => {
    items = BUSY_DAY;
    renderTasks(<TasksPage />, { path: '/tasks?view=month&date=2031-05-14', pattern: '/tasks', preferences: { listViewModes: {} } });
    await screen.findByText('Busy task 3');
    expect(screen.queryByText('Busy task 4')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /2 more tasks/ }));
    await waitFor(() => expect(lastCalendarRead()?.get('from')).toBe('2031-05-19'));
    expect(lastCalendarRead()?.get('to')).toBe('2031-05-25');
    expect(await screen.findByText('Busy task 5')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: core('calendar.view.week') })).toBeChecked();
    expect(savedViewModes()).toEqual([]);
  });
});

describe('the calendar on My tasks', () => {
  it('asks for the reader’s open, published tasks, and links a count to its own list without a status category', async () => {
    renderTasks(<MyTasksPage />, {
      path: '/tasks/mine',
      pattern: '/tasks/mine',
      preferences: { listViewModes: { 'tasks-mine': 'calendar', tasks: 'list' } },
    });
    const count = await screen.findByRole('link', { name: plural('calendar.counts.overdueBefore', 1) });
    const asked = lastCalendarRead()!;
    expect(asked.getAll('assignee')).toEqual(['me']);
    expect(asked.getAll('statusCategory')).toEqual(['open']);
    expect(asked.get('draft')).toBe('false');
    const href = new URL(count.getAttribute('href') ?? '', 'http://admin.test');
    expect(href.pathname).toBe('/tasks/mine');
    expect(href.searchParams.get('view')).toBe('list');
    expect(href.searchParams.get('overdue')).toBe('true');
    expect(href.searchParams.get('dueTo')).toBe('2031-05-11');
    expect(href.searchParams.has('statusCategory')).toBe(false);
  });

  it('is remembered for My tasks alone when chosen there', async () => {
    renderTasks(<MyTasksPage />, { path: '/tasks/mine', pattern: '/tasks/mine', preferences: { listViewModes: {} } });
    await screen.findByText('From the list');
    await userEvent.click(viewButton('calendar'));
    await waitFor(() => expect(lastCalendarRead()).toBeDefined());
    expect(savedViewModes()).toEqual([{ listViewModes: { 'tasks-mine': 'calendar' } }]);
  });
});
