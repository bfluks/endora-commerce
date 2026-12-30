import { useCallback, useMemo, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { AdminListViewMode, TaskCalendarView as TaskCalendarViewName } from '@endora-commerce/contracts';
import { useListViewModePreference } from '@endora-commerce/admin-kit/lib';
import type { DayKey } from '@endora-commerce/admin-kit/components';
import {
  DATE_PARAM,
  VIEW_PARAM,
  calendarCountHref,
  calendarTaskHref,
  keepTaskView,
  readTaskView,
  withTaskView,
  type TaskViewState,
} from '../../lib/task-view-address.js';
import { TaskCalendar } from './TaskCalendar.js';

/** The views the switch of *Tasks* and *My tasks* offers. */
export const TASK_SCREEN_MODES: readonly AdminListViewMode[] = ['list', 'board', 'calendar'];

export interface TaskScreenView extends TaskViewState {
  /** The screen's address, keyed by its own text. */
  params: URLSearchParams;
  /** The switch was pressed: remembered for this screen, and the address follows the remembered choice. */
  choose: (mode: AdminListViewMode) => void;
  /** New filters, the view and day on screen kept; one history entry for the screen. */
  setFilters: (next: URLSearchParams) => void;
}

/**
 * Which view a task screen shows and how it changes (`specs/226-department-tasks/`
 * research R10): **a view in the address wins and nothing is remembered** — a
 * shared link, a count's list, the way back from a task; without one the
 * choice remembered for this screen (`listViewModes[listId]`) applies. The
 * switch saves the choice and takes the view out of the address, so the two
 * cannot disagree afterwards.
 */
export function useTaskScreenView(listId: string): TaskScreenView {
  const [remembered, remember] = useListViewModePreference(listId);
  const [searchParams, setSearchParams] = useSearchParams();
  const address = searchParams.toString();
  const params = useMemo(() => new URLSearchParams(address), [address]);
  const state = readTaskView(params, remembered);

  const choose = useCallback(
    (mode: AdminListViewMode): void => {
      remember(mode);
      const next = new URLSearchParams(address);
      next.delete(VIEW_PARAM);
      next.delete(DATE_PARAM);
      setSearchParams(next, { replace: true });
    },
    [remember, address, setSearchParams],
  );

  const setFilters = useCallback(
    (next: URLSearchParams): void => setSearchParams(keepTaskView(new URLSearchParams(address), next), { replace: true }),
    [address, setSearchParams],
  );

  return { ...state, params, choose, setFilters };
}

export interface TaskCalendarViewProps {
  view: TaskScreenView;
  /** The API's filters — `/tasks/mine`'s implied ones included. */
  filters: URLSearchParams;
  filtered: boolean;
  /** *My tasks*: its list implies the status category, so a count's link does not send it. */
  mine: boolean;
}

/**
 * `TaskCalendar` on *Tasks* and *My tasks* (research R11): it owns the address.
 * Moving to another week or month, or to a day's week from *+N more*, writes
 * `view` and `date` as a new history entry, so the browser's *Back* returns
 * to the range before and a reloaded or shared address opens the same one —
 * without touching what is remembered. A task's link leads back to the range on
 * screen, also when the address named no day; a count
 * opens the screen's list with exactly the tasks it counts.
 */
export function TaskCalendarView({ view, filters, filtered, mine }: TaskCalendarViewProps): ReactNode {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { params, calendarView, date } = view;

  const onNavigate = useCallback(
    (next: TaskCalendarViewName, day: DayKey): void => {
      void navigate({ pathname, search: `?${withTaskView(params, 'calendar', next, day).toString()}` });
    },
    [navigate, pathname, params],
  );

  return (
    <TaskCalendar
      view={calendarView}
      date={date}
      filters={filters}
      filtered={filtered}
      onNavigate={onNavigate}
      taskHref={(taskId, anchor): string => calendarTaskHref(taskId, { pathname, params }, calendarView, anchor)}
      countHref={(kind, context): string => calendarCountHref({ pathname, params }, kind, context.from, { mine })}
    />
  );
}
