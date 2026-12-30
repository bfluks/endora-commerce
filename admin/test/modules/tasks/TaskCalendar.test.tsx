import { useState, type ReactElement, type ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskCalendar as TaskCalendarAnswer, TaskCalendarItem } from '@endora-commerce/contracts';
import { ApiError } from '@endora-commerce/admin-kit/lib';
import { setMobileViewport } from '../../setup';
import { core, en, renderTasks, taskSummary } from './tasks-fixtures';

/**
 * The task calendar on its own (`specs/226-department-tasks/` FR-034 – FR-042,
 * FR-059; T212, T214). It is rendered **with props alone, at an address that
 * is not a Tasks screen's**, as a dashboard will render it: it asks the server
 * for the range it is given and draws each task on the day the server
 * answered. The browser here is in another zone than the Tasks zone, and the
 * days are years away from any day this suite runs on.
 */

const browserZone = process.env['TZ'];
// The browser on the American west coast; the Tasks zone, UTC+14.
process.env['TZ'] = 'America/Los_Angeles';
afterAll(() => {
  if (browserZone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = browserZone;
});

const getSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
  return {
    ...actual,
    apiClient: { get: (...args: unknown[]) => getSpy(...args), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  };
});

const { TaskCalendar } = await import('../../../../packages/modules/tasks/src/admin/components/calendar/TaskCalendar');

const CALENDAR_PATH = '/api/v1/admin/tasks/calendar';
const ZONE = 'Pacific/Kiritimati';

function item(overrides: Partial<TaskCalendarItem> & { id: string }): TaskCalendarItem {
  return { ...taskSummary({ context: null }), dueTime: null, ...overrides };
}

/** Due 00:30 on 14 May in the Tasks zone — still 13 May in the browser's. */
const AFTER_MIDNIGHT = item({
  id: '00000000-0000-4000-8000-00000000c001',
  number: 'TSK-000101',
  title: 'Count the pallets',
  dueOn: '2031-05-14',
  dueAt: '2031-05-13T10:30:00.000Z',
  dueTime: '00:30',
});

function answer(overrides: Partial<TaskCalendarAnswer> = {}): TaskCalendarAnswer {
  return {
    timeZone: ZONE,
    today: '2031-05-14',
    from: '2031-05-12',
    to: '2031-05-18',
    items: [AFTER_MIDNIGHT],
    truncated: false,
    counts: { undated: 0, overdueBefore: 0 },
    ...overrides,
  };
}

function plural(key: string, count: number, params: Record<string, string | number> = {}): string {
  return en(`${key}.${count === 1 ? 'one' : 'other'}`, { count, ...params });
}

function calendarCalls(): URLSearchParams[] {
  return getSpy.mock.calls
    .map(([path]) => path as string)
    .filter((path) => path.startsWith(CALENDAR_PATH))
    .map((path) => new URLSearchParams(path.split('?')[1] ?? ''));
}

const countHref = vi.fn((kind: string, context: { from: string }) => `/elsewhere/${kind}/${context.from}`);
const onNavigate = vi.fn();

type Props = Parameters<typeof TaskCalendar>[0];

function calendarOf(props: Partial<Props>): ReactElement {
  return (
    <TaskCalendar
      view="week"
      date="2031-05-14"
      filters={new URLSearchParams('priority=high')}
      onNavigate={onNavigate}
      taskHref={(id): string => `/tasks/${id}?returnTo=%2Fdashboard`}
      countHref={countHref}
      {...props}
    />
  );
}

function show(props: Partial<Props> = {}): void {
  renderTasks(calendarOf(props), { path: '/dashboard', pattern: '/dashboard' });
}

/**
 * A dashboard that draws the calendar again with props of its own: a new but
 * equal filters object on each render, and a button that moves the day.
 */
function Host(props: { dates: [string, string] }): ReactNode {
  const [index, setIndex] = useState(0);
  const [renders, setRenders] = useState(0);
  return (
    <>
      <button type="button" onClick={(): void => setRenders(renders + 1)}>
        draw again
      </button>
      <button type="button" onClick={(): void => setIndex(1)}>
        next day
      </button>
      {calendarOf({ date: props.dates[index]!, filters: new URLSearchParams('priority=high') })}
    </>
  );
}

/** The calendar's own width, read at mount and reported on a resize; the window stays as `setMobileViewport` says. */
function containerWidth(width: number): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width }) as DOMRect);
}

/** The cell of the week under the column whose header holds `dayNumber`. */
function weekCell(dayNumber: string): HTMLElement {
  const table = screen.getByRole('table');
  const headers = within(table).getAllByRole('columnheader');
  const column = headers.findIndex((header) => within(header).queryByText(dayNumber, { exact: true }) !== null);
  expect(column).toBeGreaterThanOrEqual(0);
  const row = within(table).getAllByRole('row')[1]!;
  return within(row).getAllByRole('cell')[column]!;
}

beforeEach(() => {
  setMobileViewport(false);
  getSpy.mockReset();
  countHref.mockClear();
  onNavigate.mockReset();
  getSpy.mockImplementation((path: string) =>
    path.startsWith(CALENDAR_PATH) ? Promise.resolve({ data: answer() }) : Promise.reject(new Error(`unexpected GET ${path}`)),
  );
});

describe('TaskCalendar, with props alone', () => {
  it('asks for the week it is given with its filters, and draws a task on the day the server answered', async () => {
    show();
    const link = await screen.findByRole('link', { name: /Count the pallets/ });
    expect(calendarCalls()).toHaveLength(1);
    const asked = calendarCalls()[0]!;
    expect(asked.get('from')).toBe('2031-05-12');
    expect(asked.get('to')).toBe('2031-05-18');
    expect(asked.get('priority')).toBe('high');
    expect(asked.has('view')).toBe(false);
    // On the 14th, the Tasks zone's day, at its time — not the browser's 13th at 03:30.
    expect(within(weekCell('14')).getByRole('link', { name: /Count the pallets/ })).toBe(link);
    expect(within(weekCell('13')).queryByRole('link')).toBeNull();
    expect(link).toHaveTextContent('12:30');
    expect(link).toHaveAttribute('href', `/tasks/${AFTER_MIDNIGHT.id}?returnTo=%2Fdashboard`);
    expect(screen.getByText(en('calendar.timeZone', { zone: ZONE }))).toBeInTheDocument();
  });

  it('asks by the view alone without a date, and takes its days and today from the answer', async () => {
    getSpy.mockImplementation(() =>
      Promise.resolve({ data: answer({ from: '2031-04-28', to: '2031-06-08' }) }),
    );
    show({ view: 'month', date: null });
    await screen.findByRole('link', { name: /Count the pallets/ });
    const asked = calendarCalls()[0]!;
    expect(asked.get('view')).toBe('month');
    expect(asked.has('from')).toBe(false);
    expect(screen.getByRole('heading', { name: 'May 2031' })).toBeInTheDocument();
    const today = screen.getByRole('table').querySelector('[aria-current="date"]');
    expect(today).toHaveAttribute('datetime', '2031-05-14');
    await userEvent.click(screen.getByRole('button', { name: core('calendar.next.month') }));
    expect(onNavigate).toHaveBeenCalledWith('month', '2031-06-14');
  });

  it('says overdue, draft and private in words, and nothing of the kind for a plain task', async () => {
    getSpy.mockImplementation(() =>
      Promise.resolve({
        data: answer({
          items: [
            item({ id: '00000000-0000-4000-8000-00000000c002', title: 'Late, draft and private', dueOn: '2031-05-12', overdue: true, draft: true, private: true }),
            item({ id: '00000000-0000-4000-8000-00000000c003', title: 'Plain task', dueOn: '2031-05-12' }),
          ],
        }),
      }),
    );
    show();
    const marked = await screen.findByRole('link', { name: /Late, draft and private/ });
    for (const word of [en('list.overdue'), en('detail.draftBadge'), en('detail.privateBadge')]) {
      expect(marked).toHaveTextContent(word);
    }
    const plain = screen.getByRole('link', { name: /Plain task/ });
    for (const word of [en('list.overdue'), en('detail.draftBadge'), en('detail.privateBadge')]) {
      expect(plain).not.toHaveTextContent(word);
    }
    // Its number and its status are on it too.
    expect(marked).toHaveTextContent('TSK-000001');
    expect(marked).toHaveTextContent('To do');
  });

  it('offers no way to change a date: the days hold links and nothing else', async () => {
    show();
    await screen.findByRole('link', { name: /Count the pallets/ });
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('link')).toHaveLength(1);
    expect(within(table).queryAllByRole('button')).toHaveLength(0);
    expect(within(table).queryAllByRole('textbox')).toHaveLength(0);
    expect(table.querySelector('[draggable="true"]')).toBeNull();
  });

  it('announces the cut at 500, naming the day from which the days are not whole', async () => {
    getSpy.mockImplementation(() => Promise.resolve({ data: answer({ truncated: true }) }));
    show();
    const cut = plural('calendar.truncated', 500, { date: 'Wednesday, May 14' });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(cut));
  });

  it('says nothing of a cut when the answer is whole', async () => {
    show();
    await screen.findByRole('link', { name: /Count the pallets/ });
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
  });

  it('asks again for nothing when it is drawn again with equal filters, and asks for a new day', async () => {
    renderTasks(<Host dates={['2031-05-14', '2031-05-21']} />, { path: '/dashboard', pattern: '/dashboard' });
    await screen.findByRole('link', { name: /Count the pallets/ });
    await userEvent.click(screen.getByRole('button', { name: 'draw again' }));
    await userEvent.click(screen.getByRole('button', { name: 'draw again' }));
    expect(calendarCalls()).toHaveLength(1);
    // The control: a new day is a new read.
    await userEvent.click(screen.getByRole('button', { name: 'next day' }));
    await waitFor(() => expect(calendarCalls()).toHaveLength(2));
  });

  it('draws the answer to the last read when an earlier one arrives after it', async () => {
    const pending: Array<(value: unknown) => void> = [];
    getSpy.mockImplementation(() => new Promise((done) => pending.push(done)));
    renderTasks(<Host dates={['2031-05-14', '2031-05-21']} />, { path: '/dashboard', pattern: '/dashboard' });
    await waitFor(() => expect(pending).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'next day' }));
    await waitFor(() => expect(pending).toHaveLength(2));
    const later = item({ id: '00000000-0000-4000-8000-00000000c020', title: 'Of the later week', dueOn: '2031-05-21' });
    await act(async () => {
      pending[1]!({ data: answer({ from: '2031-05-19', to: '2031-05-25', items: [later] }) });
    });
    await screen.findByRole('link', { name: /Of the later week/ });
    await act(async () => {
      pending[0]!({ data: answer() });
    });
    expect(screen.queryByRole('link', { name: /Count the pallets/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Of the later week/ })).toBeInTheDocument();
  });

  it('does not move when Today is pressed on the range of today', async () => {
    show();
    await screen.findByRole('link', { name: /Count the pallets/ });
    await userEvent.click(screen.getByRole('button', { name: core('calendar.today') }));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('moves to today’s week when Today is pressed on another week', async () => {
    getSpy.mockImplementation(() => Promise.resolve({ data: answer({ from: '2031-05-19', to: '2031-05-25', items: [] }) }));
    show({ date: '2031-05-21' });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(en('calendar.empty')));
    await userEvent.click(screen.getByRole('button', { name: core('calendar.today') }));
    expect(onNavigate).toHaveBeenCalledWith('week', '2031-05-14');
  });

  it('gives a task’s link the day on screen, which is the server’s today when no date was given', async () => {
    // The server's today is another day than the task's.
    getSpy.mockImplementation(() => Promise.resolve({ data: answer({ today: '2031-05-16' }) }));
    const taskHref = vi.fn((id: string, anchor: string) => `/tasks/${id}?anchor=${anchor}`);
    show({ date: null, taskHref });
    const link = await screen.findByRole('link', { name: /Count the pallets/ });
    expect(link).toHaveAttribute('href', `/tasks/${AFTER_MIDNIGHT.id}?anchor=2031-05-16`);
  });

  it('gives a month entry’s whole title to a pointer, which the cell cuts to a line', async () => {
    const long = 'Count the pallets in the north warehouse before the inventory closes';
    getSpy.mockImplementation(() =>
      Promise.resolve({ data: answer({ from: '2031-04-28', to: '2031-06-08', items: [{ ...AFTER_MIDNIGHT, title: long }] }) }),
    );
    show({ view: 'month' });
    const link = await screen.findByRole('link', { name: new RegExp(long) });
    expect(link).toHaveAttribute('title', long);
  });

  it('links each count to its list, and writes a zero as text', async () => {
    getSpy.mockImplementation(() => Promise.resolve({ data: answer({ counts: { undated: 3, overdueBefore: 0 } }) }));
    show();
    const undated = await screen.findByRole('link', { name: plural('calendar.counts.undated', 3) });
    expect(undated).toHaveAttribute('href', '/elsewhere/undated/2031-05-12');
    expect(countHref).toHaveBeenCalledWith('undated', { from: '2031-05-12' });
    const overdue = screen.getByText(plural('calendar.counts.overdueBefore', 0));
    expect(overdue.closest('a')).toBeNull();
  });

  it('says it is loading, then that the week is empty, in words', async () => {
    let resolve: (value: unknown) => void = () => {};
    getSpy.mockImplementation(() => new Promise((done) => (resolve = done)));
    show();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(en('calendar.loading')));
    resolve({ data: answer({ items: [] }) });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(en('calendar.empty')));
  });

  it('says that a filter hides every task of the range', async () => {
    getSpy.mockImplementation(() => Promise.resolve({ data: answer({ items: [] }) }));
    show({ filtered: true });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(en('calendar.emptyFiltered')));
  });

  it('says that the read failed and reads again on Retry', async () => {
    getSpy.mockImplementationOnce(() => Promise.reject(new Error('network down')));
    show();
    expect(await screen.findByText(en('calendar.error'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: core('common.action.retry') }));
    await screen.findByRole('link', { name: /Count the pallets/ });
    expect(calendarCalls()).toHaveLength(2);
  });

  it('says that the reader may not see tasks when the server refuses', async () => {
    getSpy.mockImplementation(() => Promise.reject(new ApiError(403, { error: { code: 'FORBIDDEN', message: 'Forbidden' } } as ConstructorParameters<typeof ApiError>[1])));
    show();
    expect(await screen.findByText(en('calendar.forbidden'))).toBeInTheDocument();
  });
});

describe('TaskCalendar cut at 500 (FR-042)', () => {
  // The answer is ordered by day and cut on Wednesday the 14th: that day may have more, the days after it are not known.
  const before = item({ id: '00000000-0000-4000-8000-00000000c030', title: 'Monday’s task', dueOn: '2031-05-12' });
  const onCut = item({ id: '00000000-0000-4000-8000-00000000c031', title: 'Wednesday’s task', dueOn: '2031-05-14' });
  const none = en('calendar.day.none');
  const partial = en('calendar.day.partial');
  const unknown = en('calendar.day.unknown');

  function cut(items: TaskCalendarItem[], range: Partial<TaskCalendarAnswer> = {}): void {
    getSpy.mockImplementation(() => Promise.resolve({ data: answer({ items, truncated: true, ...range }) }));
  }

  it('in the week: says the day of the cut is not whole and the later days not shown; a day before it says No tasks', async () => {
    cut([before, onCut]);
    show();
    await screen.findByRole('link', { name: /Wednesday’s task/ });
    expect(weekCell('13')).toHaveTextContent(none);
    expect(weekCell('14')).toHaveTextContent(partial);
    for (const day of ['15', '16', '17', '18']) {
      expect(weekCell(day)).toHaveTextContent(unknown);
      expect(weekCell(day)).not.toHaveTextContent(none);
    }
  });

  it('in the week, every entry on one day: the days before it say No tasks, the days after it are not shown', async () => {
    cut([onCut]);
    show();
    await screen.findByRole('link', { name: /Wednesday’s task/ });
    expect(weekCell('12')).toHaveTextContent(none);
    expect(weekCell('14')).toHaveTextContent(partial);
    expect(weekCell('15')).toHaveTextContent(unknown);
  });

  it('in the month: no count on the day of the cut, not shown after it, and an exact count before it', async () => {
    const many = (day: string, prefix: string): TaskCalendarItem[] =>
      [1, 2, 3, 4].map((n) => item({ id: `00000000-0000-4000-8000-0000000${prefix}00${n}`, title: `${day} task ${n}`, dueOn: day }));
    cut([...many('2031-05-13', 'c4'), ...many('2031-05-14', 'c5')], { from: '2031-04-28', to: '2031-06-08' });
    show({ view: 'month' });
    await screen.findByRole('link', { name: /2031-05-14 task 1/ });
    const cellOf = (day: string): HTMLElement =>
      screen.getByRole('table').querySelector(`time[datetime="${day}"]`)?.closest('td') as HTMLElement;
    expect(within(cellOf('2031-05-14')).queryByRole('button', { name: /more task/ })).toBeNull();
    const open = within(cellOf('2031-05-14')).getByRole('button', {
      name: en('calendar.day.partialLabel', { date: 'Wednesday, May 14' }),
    });
    expect(cellOf('2031-05-15')).toHaveTextContent(unknown);
    // The control: the 13th, before the cut, counts its one more.
    expect(within(cellOf('2031-05-13')).getByRole('button', { name: /1 more task/ })).toBeInTheDocument();
    await userEvent.click(open);
    expect(onNavigate).toHaveBeenCalledWith('week', '2031-05-14');
  });

  it('in the list of days: the day of the cut does not count, the later days are not shown, a day before says No tasks', async () => {
    setMobileViewport(true);
    cut([before, onCut]);
    show();
    await screen.findByRole('link', { name: /Wednesday’s task/ });
    const heading = (name: string): HTMLElement =>
      screen.getAllByRole('heading', { level: 3 }).find((h) => h.textContent?.includes(name))!;
    expect(heading('Tuesday, May 13')).toHaveTextContent(none);
    expect(heading('Wednesday, May 14')).toHaveTextContent(partial);
    expect(heading('Wednesday, May 14')).not.toHaveTextContent(plural('calendar.day.count', 1));
    expect(heading('Thursday, May 15')).toHaveTextContent(unknown);
    expect(heading('Thursday, May 15')).not.toHaveTextContent(none);
  });

  it('in the list of a month’s days: the day of the cut is listed, and the days after it said not to be shown', async () => {
    setMobileViewport(true);
    cut([before, onCut], { from: '2031-04-28', to: '2031-06-08' });
    show({ view: 'month' });
    await screen.findByRole('link', { name: /Wednesday’s task/ });
    const days = screen.getAllByRole('heading', { level: 3 });
    expect(days.map((day) => day.textContent ?? '')).toEqual([expect.stringContaining('Monday, May 12'), expect.stringContaining('Wednesday, May 14')]);
    expect(days[1]).toHaveTextContent(partial);
    expect(screen.getByText(en('calendar.day.unknownAfter'))).toBeInTheDocument();
  });
});

describe('TaskCalendar in a narrow place on a wide screen', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws the week as a list of days when its own width is too small, though the window is wide', async () => {
    containerWidth(700);
    show();
    await screen.findByRole('link', { name: /Count the pallets/ });
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(7);
  });

  it('draws the week as a table when its own width is enough, though the window is narrow', async () => {
    setMobileViewport(true);
    containerWidth(1000);
    show();
    await screen.findByRole('link', { name: /Count the pallets/ });
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});

describe('TaskCalendar under 640 px', () => {
  const DAY_ITEMS = [
    item({ id: '00000000-0000-4000-8000-00000000c010', title: 'Undated hour', dueOn: '2031-05-13' }),
    item({ id: '00000000-0000-4000-8000-00000000c011', title: 'Nine o’clock', dueOn: '2031-05-13', dueTime: '09:00' }),
    item({ id: '00000000-0000-4000-8000-00000000c012', title: 'Two o’clock', dueOn: '2031-05-13', dueTime: '14:00' }),
    item({ id: '00000000-0000-4000-8000-00000000c013', title: 'Next day', dueOn: '2031-05-16' }),
  ];

  beforeEach(() => {
    setMobileViewport(true);
    getSpy.mockImplementation(() => Promise.resolve({ data: answer({ items: DAY_ITEMS }) }));
  });

  it('draws the week as a list of days, each a heading, the tasks in the order of time', async () => {
    show();
    await screen.findByRole('link', { name: /Next day/ });
    expect(screen.queryByRole('table')).toBeNull();
    const days = screen.getAllByRole('heading', { level: 3 });
    expect(days).toHaveLength(7);
    expect(days[1]).toHaveTextContent('Tuesday, May 13');
    const titles = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('href')?.startsWith('/tasks/'))
      .map((link) => link.textContent ?? '');
    expect(titles.map((text) => DAY_ITEMS.findIndex((entry) => text.includes(entry.title)))).toEqual([0, 1, 2, 3]);
    // Each task is under its own day's heading.
    const tuesday = days[1]!.closest('section')!;
    expect(within(tuesday).getAllByRole('link')).toHaveLength(3);
  });

  it('draws the month as a list of the days that have tasks, each a heading', async () => {
    getSpy.mockImplementation(() =>
      Promise.resolve({ data: answer({ from: '2031-04-28', to: '2031-06-08', items: DAY_ITEMS }) }),
    );
    show({ view: 'month' });
    await screen.findByRole('link', { name: /Next day/ });
    expect(screen.queryByRole('table')).toBeNull();
    const days = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent ?? '');
    expect(days).toHaveLength(2);
    expect(days[0]).toContain('Tuesday, May 13');
    expect(days[1]).toContain('Friday, May 16');
  });

  it('lists only the month’s own days, not those of the weeks around it', async () => {
    const neighbours = [
      item({ id: '00000000-0000-4000-8000-00000000c060', title: 'Last of April', dueOn: '2031-04-30' }),
      item({ id: '00000000-0000-4000-8000-00000000c061', title: 'Early June', dueOn: '2031-06-03' }),
    ];
    getSpy.mockImplementation(() =>
      Promise.resolve({ data: answer({ from: '2031-04-28', to: '2031-06-08', items: [...neighbours, ...DAY_ITEMS] }) }),
    );
    show({ view: 'month' });
    await screen.findByRole('link', { name: /Next day/ });
    expect(screen.queryByRole('link', { name: /Last of April/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Early June/ })).toBeNull();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2);
  });
});
