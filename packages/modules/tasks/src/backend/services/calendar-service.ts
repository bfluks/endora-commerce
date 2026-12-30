import {
  addCalendarDays,
  TASK_CALENDAR_ITEMS_MAX,
  type TaskCalendar,
  type TaskCalendarCounts,
  type TaskCalendarQuery,
  type TranslationLanguage,
} from '@endora-commerce/contracts';
import { calendarRangeAround, timeOfDayIn, todayIn } from '../domain/due-moment.js';
import type { TaskBoardFilters, TaskService } from './task-service.js';

/**
 * The calendar of *Tasks* and *My tasks* (`specs/226-department-tasks/`
 * User Story 4, research R9, `contracts/admin-api.md` §4).
 *
 * It is one read of the list (`TaskService.dueBetween`): the visibility
 * pre-filter first, then every filter and the custom-field filter, so a Task
 * the list hides is hidden here, and a Task's day is `tasks.due_on`, the
 * column the due filters use (SC-005). The two counts are the list's count of
 * exactly the query each one's link opens, under the same visibility scope.
 *
 * The statements are fixed: the items, the facts of their page, two counts —
 * none per Task.
 */

export interface TaskCalendarServiceDeps {
  tasks: Pick<TaskService, 'dueBetween'>;
  /** `tasks.time_zone` — the zone the days and due times are in (FR-036). */
  timeZone: () => Promise<string>;
  /**
   * The server's clock, for the day it is — which week or month a read without
   * a range answers; a test stops it. Whether a Task is overdue is the
   * database's clock, as on the list.
   */
  now?: () => Date;
}

/** The list's filters out of a calendar query: no range, no view. */
function filtersOf(query: TaskCalendarQuery): TaskBoardFilters {
  const { from: _from, to: _to, view: _view, ...filters } = query;
  return filters;
}

/**
 * The query each count's link opens (`contracts/admin-api.md` §4): the
 * reader's filters, open Tasks only, and — for the overdue count — overdue up
 * to the day before the range, or the reader's own `dueTo` when it is earlier.
 *
 * A filter of the reader's that contradicts a count makes it `null` — nothing
 * can be in it, and the link is not offered: a status category without
 * *open*, `noDueDate=false` for the undated count, `overdue=false` for the
 * overdue one. Any other filter narrows the count, and its link carries it.
 */
export function calendarCountQueries(
  filters: TaskBoardFilters,
  from: string,
): Record<keyof TaskCalendarCounts, TaskBoardFilters | null> {
  const categories = filters.statusCategory ?? [];
  if (categories.length > 0 && !categories.includes('open')) return { undated: null, overdueBefore: null };
  const dayBefore = addCalendarDays(from, -1);
  const open = { ...filters, statusCategory: ['open' as const] };
  return {
    undated: filters.noDueDate === false ? null : { ...open, noDueDate: true },
    overdueBefore:
      filters.overdue === false
        ? null
        : {
            ...open,
            overdue: true,
            dueTo: filters.dueTo !== undefined && filters.dueTo < dayBefore ? filters.dueTo : dayBefore,
          },
  };
}

export class TaskCalendarService {
  constructor(private readonly deps: TaskCalendarServiceDeps) {}

  /** `GET /tasks/calendar`. */
  async read(query: TaskCalendarQuery, language: TranslationLanguage): Promise<TaskCalendar> {
    const timeZone = await this.deps.timeZone();
    const today = todayIn(timeZone, this.deps.now?.() ?? new Date());
    const { from, to } =
      query.from !== undefined && query.to !== undefined
        ? { from: query.from, to: query.to }
        : calendarRangeAround(query.view, today);
    const filters = filtersOf(query);
    // Without a status or a category, open Tasks only (FR-039).
    const shown: TaskBoardFilters =
      (filters.status?.length ?? 0) === 0 && (filters.statusCategory?.length ?? 0) === 0
        ? { ...filters, statusCategory: ['open'] }
        : filters;
    const read = await this.deps.tasks.dueBetween(
      { filters: shown, from, to, limit: TASK_CALENDAR_ITEMS_MAX, counts: calendarCountQueries(filters, from) },
      language,
    );
    return {
      timeZone,
      today,
      from,
      to,
      items: read.items.map((summary) => ({
        ...summary,
        dueTime: summary.dueAt === null ? null : timeOfDayIn(new Date(summary.dueAt), timeZone),
      })),
      truncated: read.more,
      counts: read.counts,
    };
  }
}
