import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  TASK_CALENDAR_ITEMS_MAX,
  type TaskCalendar as TaskCalendarAnswer,
  type TaskCalendarItem,
  type TaskCalendarView,
} from '@endora-commerce/contracts';
import { ApiError, useNarrowScreen } from '@endora-commerce/admin-kit/lib';
import { useAppLanguage, useTranslation, useTranslationContext } from '@endora-commerce/admin-kit/i18n';
import {
  CalendarFrame,
  CalendarMonthTable,
  addDays,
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
  /** A task's address, carrying the way back. */
  taskHref: (taskId: string) => string;
  /** The list of exactly the tasks a count counts (`contracts/admin-api.md` §4). */
  countHref: (kind: TaskCalendarCountKind, context: TaskCalendarCountContext) => string;
  /** The level of the range title; a day under 640 px is one under it. */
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
 */
export function TaskCalendar(props: TaskCalendarProps): ReactNode {
  const { view, date, filters, filtered = false, onNavigate, taskHref, countHref } = props;
  const TitleHeading = props.titleHeading ?? 'h2';
  const dayHeading = TitleHeading === 'h2' ? 'h3' : 'h4';
  const t = useTranslation('tasks');
  const { tPlural } = useTranslationContext();
  const { language } = useAppLanguage();
  const narrow = useNarrowScreen();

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

  // After *+N more* the month gives way to a week: focus goes to what is drawn instead of the body.
  const drawnRef = useRef<HTMLDivElement>(null);
  const focusDrawn = useRef(false);
  useLayoutEffect(() => {
    if (focusDrawn.current && view === 'week') {
      focusDrawn.current = false;
      drawnRef.current?.focus();
    }
  }, [view]);

  const renderEntry = (entry: TaskCalendarItem, variant: 'compact' | 'full'): ReactNode => (
    <TaskCalendarEntry task={entry} href={taskHref(entry.id)} variant={variant} />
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
            days={view === 'week' ? weekDays(anchor) : monthMatrix(anchor).flat()}
            today={today}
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
            focusDrawn.current = true;
            onNavigate('week', day);
          }}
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
    <CalendarFrame<TaskCalendarView>
      views={VIEWS}
      view={view}
      date={anchor}
      today={today}
      onNavigate={onNavigate}
      state={load.state}
      hasEntries={hasEntries}
      messages={{
        loading: t('calendar.loading'),
        empty: filtered ? t('calendar.emptyFiltered') : t('calendar.empty'),
        error: load.state === 'error' && load.forbidden ? t('calendar.forbidden') : t('calendar.error'),
      }}
      onRetry={(): void => setAttempt((previous) => previous + 1)}
      notice={answer?.truncated ? t('calendar.truncated', { count: TASK_CALENDAR_ITEMS_MAX }) : undefined}
      timeZoneNote={known ? t('calendar.timeZone', { zone: answer?.timeZone ?? known.timeZone }) : undefined}
      titleHeading={TitleHeading}
    >
      <div ref={drawnRef} tabIndex={-1} className="space-y-3 focus-visible:outline-none">
        {counts}
        {drawn}
      </div>
    </CalendarFrame>
  );
}
