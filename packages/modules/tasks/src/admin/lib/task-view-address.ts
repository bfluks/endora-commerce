import type { AdminListViewMode, TaskCalendarView } from '@endora-commerce/contracts';
import { addDays, isDayKey, type DayKey } from '@endora-commerce/admin-kit/components';
import { withReturnTo } from '@endora-commerce/admin-kit/lib';
import { filtersOnly } from './task-filters.js';

/**
 * Which view *Tasks* and *My tasks* show, as the address carries it
 * (`specs/226-department-tasks/` research R10; `contracts/admin-ui.md` §6).
 *
 * `view` names `list`, `board`, `week` or `month`; `date` the day a calendar is
 * anchored on. **A view in the address wins and nothing is remembered**: a
 * link a colleague sent, a count's list, the way back from a task. Without
 * one, the remembered choice applies, and a remembered calendar opens as a
 * week. A date that does not exist reads as none: the server then answers its
 * own week or month.
 */

export const VIEW_PARAM = 'view';
export const DATE_PARAM = 'date';

export interface TaskViewState {
  mode: AdminListViewMode;
  calendarView: TaskCalendarView;
  /** The calendar's anchor day; `null` asks the server for its today. */
  date: DayKey | null;
  /** The address named the view: the remembered choice is neither applied nor changed. */
  fromAddress: boolean;
}

/** Where the screen is: its path and its address. */
export interface TaskScreenAddress {
  pathname: string;
  params: URLSearchParams;
}

export function readTaskView(params: URLSearchParams, remembered: AdminListViewMode): TaskViewState {
  const view = params.get(VIEW_PARAM);
  const raw = params.get(DATE_PARAM);
  const date = isDayKey(raw) ? raw : null;
  if (view === 'week' || view === 'month') return { mode: 'calendar', calendarView: view, date, fromAddress: true };
  if (view === 'list' || view === 'board') return { mode: view, calendarView: 'week', date: null, fromAddress: true };
  return { mode: remembered, calendarView: 'week', date: remembered === 'calendar' ? date : null, fromAddress: false };
}

/** `params` showing `mode` — for a calendar its view and day; the filters kept. */
export function withTaskView(
  params: URLSearchParams,
  mode: AdminListViewMode,
  calendarView: TaskCalendarView = 'week',
  date: DayKey | null = null,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set(VIEW_PARAM, mode === 'calendar' ? calendarView : mode);
  if (mode === 'calendar' && date !== null) next.set(DATE_PARAM, date);
  else next.delete(DATE_PARAM);
  return next;
}

/** `next` with the view and day of `current` kept — filters replaced, the view on screen not. */
export function keepTaskView(current: URLSearchParams, next: URLSearchParams): URLSearchParams {
  const kept = new URLSearchParams(next);
  for (const key of [VIEW_PARAM, DATE_PARAM]) {
    kept.delete(key);
    const value = current.get(key);
    if (value !== null) kept.set(key, value);
  }
  return kept;
}

/** The address with only what the list, the board and the calendar share: the filters and the list's sort. */
function sharedPart(params: URLSearchParams): URLSearchParams {
  const next = filtersOnly(params);
  for (const key of ['sort', 'dir']) {
    const value = params.get(key);
    if (value !== null) next.set(key, value);
  }
  return next;
}

/**
 * The list that holds exactly the tasks a count beside the calendar counts
 * (`contracts/admin-api.md` §4): the reader's filters with the status category
 * replaced by *open* — the status kept, as the server does — plus no due date,
 * or overdue up to the day before the range (or the reader's own `dueTo` when
 * that is earlier). *My tasks* implies *open* and is not sent it. It opens as
 * the list, by its address, so looking at it changes nothing remembered.
 */
export function calendarCountHref(
  here: TaskScreenAddress,
  kind: 'undated' | 'overdueBefore',
  from: DayKey,
  options: { mine: boolean },
): string {
  const next = sharedPart(here.params);
  next.delete('statusCategory');
  if (!options.mine) next.set('statusCategory', 'open');
  if (kind === 'undated') {
    next.set('noDueDate', 'true');
  } else {
    const dayBefore = addDays(from, -1);
    const own = here.params.get('dueTo');
    next.set('overdue', 'true');
    next.set('dueTo', own !== null && isDayKey(own) && own < dayBefore ? own : dayBefore);
  }
  return `${here.pathname}?${withTaskView(next, 'list').toString()}`;
}

/** A task's screen, whose *Back* leads to this calendar: the same view, day and filters. */
export function calendarTaskHref(
  taskId: string,
  here: TaskScreenAddress,
  view: TaskCalendarView,
  date: DayKey | null,
): string {
  const back = withTaskView(sharedPart(here.params), 'calendar', view, date);
  return withReturnTo(`/tasks/${taskId}`, `${here.pathname}?${back.toString()}`);
}
