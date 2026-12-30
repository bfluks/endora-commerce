import type { EntityManager } from '@mikro-orm/postgresql';
import {
  addCalendarDays,
  TASK_CALENDAR_ITEMS_MAX,
  type TaskCalendar,
  type TaskCalendarQuery,
  type TranslationLanguage,
} from '@endora-commerce/contracts';
import { calendarRangeAround, timeOfDayIn, todayIn } from '../domain/due-moment.js';
import { TASK_COLUMNS, type TaskRow } from './task-access.js';
import type { TaskBoardFilters, TaskService } from './task-service.js';

/**
 * The calendar of *Tasks* and *My tasks* (`specs/226-department-tasks/`
 * User Story 4, research R9, `contracts/admin-api.md` §4).
 *
 * It reads through the list's own conditions (`TaskService.conditions`: the
 * visibility pre-filter first, then every filter and the custom-field filter),
 * so a Task the list hides is hidden here, and a Task's day is `tasks.due_on`,
 * the column the due filters use (SC-005). Rows are shaped by the list's own
 * mapping (`TaskService.summaries`). The two counts are the list's count of
 * exactly the query each one's link opens.
 *
 * The statements are fixed: the items, the facts of their page, two counts —
 * none per Task.
 */

export interface TaskCalendarServiceDeps {
  emFactory: () => EntityManager;
  tasks: Pick<TaskService, 'visibilityScope' | 'conditions' | 'summaries' | 'count'>;
  /** `tasks.time_zone` — the zone the days and due times are in (FR-036). */
  timeZone: () => Promise<string>;
  /** The server's clock; a test may stop it. */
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
 */
export function calendarCountQueries(
  filters: TaskBoardFilters,
  from: string,
): { undated: TaskBoardFilters; overdueBefore: TaskBoardFilters } {
  const dayBefore = addCalendarDays(from, -1);
  const open = { ...filters, statusCategory: ['open' as const] };
  return {
    undated: { ...open, noDueDate: true },
    overdueBefore: {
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
    const scope = await this.deps.tasks.visibilityScope();
    const countQueries = calendarCountQueries(filters, from);
    const [rows, undated, overdueBefore] = await Promise.all([
      this.#rows(shown, scope, from, to),
      this.deps.tasks.count(countQueries.undated, scope),
      this.deps.tasks.count(countQueries.overdueBefore, scope),
    ]);
    const truncated = rows.length > TASK_CALENDAR_ITEMS_MAX;
    const page = truncated ? rows.slice(0, TASK_CALENDAR_ITEMS_MAX) : rows;
    const summaries = await this.deps.tasks.summaries(page, language, scope);
    return {
      timeZone,
      today,
      from,
      to,
      items: summaries.map((summary) => ({
        ...summary,
        dueTime: summary.dueAt === null ? null : timeOfDayIn(new Date(summary.dueAt), timeZone),
      })),
      truncated,
      counts: { undated, overdueBefore },
    };
  }

  /**
   * The Tasks due within the range under the list's conditions, by day, those
   * without a time first, then by time and number; one more than the limit, to
   * know whether there are more. The range is compared with the column as it
   * is stored, so the index on `due_on` serves it.
   */
  async #rows(
    filters: TaskBoardFilters,
    scope: Awaited<ReturnType<TaskService['visibilityScope']>>,
    from: string,
    to: string,
  ): Promise<TaskRow[]> {
    const condition = await this.deps.tasks.conditions(filters, scope);
    if (condition === null) return [];
    const where = [`t."due_on" >= ?::date`, `t."due_on" <= ?::date`, ...condition.sql];
    return (await this.deps.emFactory().execute(
      `select ${TASK_COLUMNS} from "tasks" t
        where ${where.join(' and ')}
        order by t."due_on" asc, t."due_at" asc nulls first, t."number" asc, t."id" asc
        limit ?`,
      [from, to, ...condition.params, TASK_CALENDAR_ITEMS_MAX + 1],
    )) as TaskRow[];
  }
}
