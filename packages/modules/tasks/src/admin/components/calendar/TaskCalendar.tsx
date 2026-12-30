import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  TASK_CALENDAR_ITEMS_MAX,
  type TaskCalendar as TaskCalendarAnswer,
  type TaskCalendarItem,
  type TaskCalendarView,
} from '@endora-commerce/contracts';
import { ApiError, useNarrowContainer } from '@endora-commerce/admin-kit/lib';
import { useAppLanguage, useTranslation, useTranslationContext } from '@endora-commerce/admin-kit/i18n';
import {
  CalendarFrame,
  CalendarMonthTable,
  addDays,
  dayHeadingLabel,
  monthMatrix,
  rangeTitle,
  visibleRange,
  weekDays,
  type DayKey,
} from '@endora-commerce/admin-kit/components';
import { tasksApi } from '../../api.js';
import { TaskCalendarEntry } from './TaskCalendarEntry.js';
import { TaskDayList } from './TaskDayList.js';
import { TaskWeek } from './TaskWeek.js';

const VIEWS: readonly TaskCalendarView[] = ['week', 'month'];
const NO_ITEMS: readonly TaskCalendarItem[] = [];

/**
 * The narrowest the calendar draws a grid at, measured on its own width and
 * not the window's, as a dashboard may place it in a narrow widget (FR-041):
 * seven columns of 128 px for the week, whose entries wrap their titles, and
 * the 640 px the month's two short lines need.
 */
const GRID_MIN_WIDTH: Record<TaskCalendarView, number> = { week: 896, month: 640 };

/** The first day shown when `view` is anchored on `date`. */
const firstDayOf = (view: TaskCalendarView, date: DayKey): DayKey => visibleRange(view, date).from;

/** The two counts beside the calendar (FR-038). */
export type TaskCalendarCountKind = 'undated' | 'overdueBefore';

/** What a count's link is built from: the first day shown — the overdue count is "before" it. */
export interface TaskCalendarCountContext {
  from: DayKey;
  /** The person of a row (PR 5a); absent for the calendar's own counts. */
  personId?: string;
}

export interface TaskCalendarProps {
  view: TaskCalendarView;
  /** The anchor day; `null` asks the server by `view` alone, and it answers its own today's week or month. */
  date: DayKey | null;
  /** The list's filters as the API takes them — `/tasks/mine`'s implied ones included. */
  filters: URLSearchParams;
  /** Whether the reader narrowed anything: an empty range then says that the filters hide its tasks. */
  filtered?: boolean;
  onNavigate: (view: TaskCalendarView, date: DayKey) => void;
  /**
   * A task's address, carrying the way back to `anchor` — the day the range on
   * screen is anchored on, which is the server's today when `date` is `null`.
   */
  taskHref: (taskId: string, anchor: DayKey) => string;
  /** The list of exactly the tasks a count counts (`contracts/admin-api.md` §4). */
  countHref: (kind: TaskCalendarCountKind, context: TaskCalendarCountContext) => string;
  /** The level of the range title; a day of the list of days is one under it. */
  titleHeading?: 'h2' | 'h3';
}

type Load =
  | { state: 'loading' }
  | { state: 'ready'; answer: TaskCalendarAnswer }
  | { state: 'error'; forbidden: boolean };

/**
 * The task calendar (`specs/226-department-tasks/` User Story 4, FR-033 –
 * FR-042, FR-059; research R9, R11): a week or a month of the tasks due in it,
 * **in the Tasks time zone**.
 *
 * **It works from its props alone** — the view, the day, the filters, and how
 * to link a task and a count. It reads no address and no preference, so a
 * dashboard can draw it; `TaskCalendarView` is what gives it the address of
 * *Tasks* and *My tasks*.
 *
 * The server answers the days, the zone's today and each task's day and time;
 * the browser does no zone arithmetic. Until the first answer the frame is told
 * neither the day nor today (`null`). Each task is on the day the server put
 * it on, in the server's order: no time first, then by time.
 *
 * Read only (FR-040): every entry is a link, nothing is dragged.
 *
 * **A cut answer** (`truncated`, 500 tasks, ordered by day) knows the days up
 * to its last entry's day; that day may have more, and every later day is not
 * known at all. From that day on no day says *No tasks* and none counts what
 * it does not show, in the week, the month and the list of days, and the
 * notice names the day.
 */
export function TaskCalendar(props: TaskCalendarProps): ReactNode {
  const { view, date, filters, filtered = false, onNavigate, taskHref, countHref } = props;
  const TitleHeading = props.titleHeading ?? 'h2';
  const dayHeading = TitleHeading === 'h2' ? 'h3' : 'h4';
  const t = useTranslation('tasks');
  const { tPlural } = useTranslationContext();
  const { language } = useAppLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const narrow = useNarrowContainer(containerRef, GRID_MIN_WIDTH[view]);

  const filterText = filters.toString();
  const query = useMemo(() => {
    const next = new URLSearchParams(filterText);
    if (date === null) {
      next.set('view', view);
    } else {
      const { from, to } = visibleRange(view, date);
      next.set('from', from);
      // The view's `to` is the day after; the API's is the last day shown.
      next.set('to', addDays(to, -1));
    }
    return next.toString();
  }, [filterText, view, date]);

  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  /** The last answer's today and zone: kept while the next range loads, so neither *Today* nor the zone line moves. */
  const [known, setKnown] = useState<{ today: DayKey; timeZone: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ state: 'loading' });
    tasksApi.calendar(new URLSearchParams(query), controller.signal).then(
      (answer) => {
        if (controller.signal.aborted) return;
        setKnown({ today: answer.today, timeZone: answer.timeZone });
        setLoad({ state: 'ready', answer });
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ state: 'error', forbidden: failure instanceof ApiError && failure.status === 403 });
      },
    );
    return (): void => controller.abort();
  }, [query, attempt]);

  const answer = load.state === 'ready' ? load.answer : null;
  // The anchor: the day asked for, or — asked by view alone — the server's today, whose week or month it answered.
  const anchor = date ?? answer?.today ?? null;
  const today = answer?.today ?? known?.today ?? null;

  const byDay = useMemo(() => {
    const map = new Map<DayKey, TaskCalendarItem[]>();
    for (const entry of answer?.items ?? NO_ITEMS) {
      if (entry.dueOn === null) continue;
      const list = map.get(entry.dueOn);
      if (list) list.push(entry);
      else map.set(entry.dueOn, [entry]);
    }
    return map;
  }, [answer]);
  const entriesOf = useCallback((day: DayKey): readonly TaskCalendarItem[] => byDay.get(day) ?? NO_ITEMS, [byDay]);
  // Cut at 500 and ordered by day: the last entry's day may have more, and the days after it are not known.
  const incompleteFrom: DayKey | null = answer?.truncated ? (answer.items.at(-1)?.dueOn ?? answer.from) : null;

  // After *+N more* the month gives way to a week: focus goes to the range title, which names it.
  const [focusTitle, setFocusTitle] = useState(0);

  /** A move to the range already on screen is none: it would only repeat the address in the history. */
  const navigate = (nextView: TaskCalendarView, day: DayKey): void => {
    if (anchor !== null && nextView === view && firstDayOf(view, day) === firstDayOf(view, anchor)) return;
    onNavigate(nextView, day);
  };

  const renderEntry = (entry: TaskCalendarItem, variant: 'compact' | 'full'): ReactNode => (
    <TaskCalendarEntry task={entry} href={taskHref(entry.id, anchor ?? entry.dueOn ?? '')} variant={variant} />
  );
  const entryKey = (entry: TaskCalendarItem): string => entry.id;
  const loading = load.state === 'loading';
  const hasEntries = (answer?.items.length ?? 0) > 0;

  let drawn: ReactNode = null;
  if (anchor !== null && load.state !== 'error') {
    const caption = rangeTitle(view, anchor, language);
    if (narrow) {
      drawn =
        loading || hasEntries ? (
          <TaskDayList
            days={view === 'week' ? weekDays(anchor) : monthMatrix(anchor).flat().filter((day) => day.slice(0, 7) === anchor.slice(0, 7))}
            today={today}
            incompleteFrom={incompleteFrom}
            entriesOf={entriesOf}
            entryKey={entryKey}
            renderEntry={(entry): ReactNode => renderEntry(entry, 'full')}
            showEmptyDays={view === 'week'}
            dayHeading={dayHeading}
            loading={loading}
          />
        ) : null;
    } else if (view === 'week') {
      drawn = (
        <TaskWeek
          days={weekDays(anchor)}
          today={today}
          caption={caption}
          entriesOf={entriesOf}
          entryKey={entryKey}
          renderEntry={(entry): ReactNode => renderEntry(entry, 'full')}
          loading={loading}
          incompleteFrom={incompleteFrom}
        />
      );
    } else if (today !== null) {
      drawn = (
        <CalendarMonthTable<TaskCalendarItem>
          date={anchor}
          today={today}
          caption={caption}
          loading={loading}
          entriesOf={entriesOf}
          entryKey={entryKey}
          renderEntry={(entry): ReactNode => renderEntry(entry, 'compact')}
          moreLabel={(count, day): string => tPlural('tasks', 'calendar.more', count, { date: day })}
          onMore={(day): void => {
            setFocusTitle((previous) => previous + 1);
            onNavigate('week', day);
          }}
          incomplete={
            incompleteFrom === null
              ? undefined
              : {
                  from: incompleteFrom,
                  partial: t('calendar.day.partialShort'),
                  partialLabel: (day): string => t('calendar.day.partialLabel', { date: day }),
                  unknown: t('calendar.day.unknown'),
                }
          }
        />
      );
    }
  }

  const counts = answer ? (
    <ul aria-label={t('calendar.counts.label')} className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-sm">
      {(['undated', 'overdueBefore'] as const).map((kind) => {
        const count = answer.counts[kind];
        const text = tPlural('tasks', `calendar.counts.${kind}`, count);
        return (
          <li key={kind}>
            {count > 0 ? (
              <Link
                to={countHref(kind, { from: answer.from })}
                className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:pointer-fine:min-h-0"
              >
                {text}
              </Link>
            ) : (
              <span className="inline-flex min-h-11 items-center text-muted-foreground sm:pointer-fine:min-h-0">{text}</span>
            )}
          </li>
        );
      })}
    </ul>
  ) : null;

  return (
    <div ref={containerRef} className="min-w-0">
      <CalendarFrame<TaskCalendarView>
        views={VIEWS}
        view={view}
        date={anchor}
        today={today}
        onNavigate={navigate}
        focusTitle={focusTitle}
        state={load.state}
        hasEntries={hasEntries}
        messages={{
          loading: t('calendar.loading'),
          empty: filtered ? t('calendar.emptyFiltered') : t('calendar.empty'),
          error: load.state === 'error' && load.forbidden ? t('calendar.forbidden') : t('calendar.error'),
        }}
        onRetry={(): void => setAttempt((previous) => previous + 1)}
        notice={
          incompleteFrom === null
            ? undefined
            : tPlural('tasks', 'calendar.truncated', TASK_CALENDAR_ITEMS_MAX, {
                date: dayHeadingLabel(incompleteFrom, language),
              })
        }
        timeZoneNote={known ? t('calendar.timeZone', { zone: answer?.timeZone ?? known.timeZone }) : undefined}
        titleHeading={TitleHeading}
      >
        <div className="flex flex-col gap-3">
          {counts}
          {drawn}
        </div>
      </CalendarFrame>
    </div>
  );
}
