import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Alert, AlertDescription } from '../../ui/alert.js';
import { Button } from '../../ui/button.js';
import { DateInput } from '../../ui/date-input.js';
import { Label } from '../../ui/label.js';
import { useAppLanguage } from '../../i18n/app-language-context.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { SegmentedRadio } from './SegmentedRadio.js';
import { isDayKey, rangeTitle, shiftDate, type CalendarView, type DayKey } from './date-math.js';

/** How long the date field waits after the last change before it navigates. */
const GO_TO_DATE_DELAY_MS = 300;

/** The years the date field navigates to: a year being typed passes through 0002 and 0202 on its way to 2026. */
function isPlausibleDay(value: string): value is DayKey {
  return isDayKey(value) && value >= '1970-01-01' && value <= '2199-12-31';
}

/**
 * *Go to date*: a native date field with a visible label (Jakob's Law — the
 * platform's own picker, on a phone as on a desktop).
 *
 * A native field reports a change on **every keystroke** once its three parts
 * are filled, so a date being typed is a run of other dates. The field keeps
 * its own draft and navigates once the typing has paused — one move and at
 * most one read, instead of a calendar that jumps under the fingers.
 */
function GoToDate(props: {
  id: string;
  label: string;
  /** Where the calendar is; `null` while it is not known, which disables the field. */
  date: DayKey | null;
  today: DayKey | null;
  onGo: (date: DayKey) => void;
}): ReactNode {
  const { id, label, date, today, onGo } = props;
  const [draft, setDraft] = useState<string>(date ?? '');
  const onGoRef = useRef(onGo);
  onGoRef.current = onGo;

  // The calendar moved by other means: the field follows.
  useEffect(() => setDraft(date ?? ''), [date]);

  useEffect(() => {
    if (draft === date || !isPlausibleDay(draft)) return undefined;
    const timer = window.setTimeout(() => onGoRef.current(draft), GO_TO_DATE_DELAY_MS);
    return (): void => window.clearTimeout(timer);
  }, [draft, date]);

  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="whitespace-nowrap text-xs text-muted-foreground">
        {label}
      </Label>
      <DateInput
        id={id}
        className="h-11 w-auto sm:h-9"
        value={draft}
        // The arrow keys on an emptied field, and the calendar's mark, count the frame's today.
        today={today ?? undefined}
        disabled={date === null}
        onChange={(picked): void => setDraft(picked)}
        // An emptied or half-typed field left behind shows where the calendar is.
        onBlur={(): void => {
          if (!isPlausibleDay(draft)) setDraft(date ?? '');
        }}
      />
    </div>
  );
}

/** The words of the states, in the caller's terms: "Loading events…", "No tasks in this range." */
export interface CalendarFrameMessages {
  loading: string;
  empty: string;
  error: string;
}

export interface CalendarFrameProps<V extends CalendarView = CalendarView> {
  /** Which views the switch offers, in the order drawn; none or one draws no switch. */
  views: readonly V[];
  /** The view asked for, controlled — what *Today*, *Go to date* and the switch navigate with. */
  view: V;
  /** The view drawn, when it is not the one asked for (CRM's agenda under 640 px). Defaults to `view`. */
  drawnView?: CalendarView | undefined;
  /**
   * The anchor day, controlled. `null` while the caller does not know it yet —
   * a calendar whose first read answers its days is loading, or that read
   * failed: *Previous*, *Next*, *Go to date* and the switch are disabled and no
   * range title is drawn; the states and *Retry* work as ever.
   */
  date: DayKey | null;
  /**
   * The day it is, **as the caller counts it**. The frame never asks the
   * browser: a calendar of tasks counts days in the server's zone. `null`
   * while it is not known: *Today* is disabled and no way back to today is
   * offered.
   */
  today: DayKey | null;
  onNavigate: (view: V, date: DayKey) => void;
  state: 'loading' | 'ready' | 'error';
  /** Whether anything is drawn in the range: an empty range is said, and the skip link needs a target. */
  hasEntries: boolean;
  messages: CalendarFrameMessages;
  onRetry: () => void;
  /** A sentence said with the status once the range is read — that the answer was cut, for one. */
  notice?: string | undefined;
  /** Controls the caller adds to the toolbar — CRM's *Mine / All*. */
  toolbarExtra?: ReactNode;
  /** The line under the toolbar that names the zone the days and times are in. */
  timeZoneNote?: ReactNode;
  /**
   * The level of the range title. The frame draws no day headings; a caller
   * that heads its days (CRM's agenda) puts them one level under this.
   */
  titleHeading?: 'h2' | 'h3' | undefined;
  /**
   * Changed by the caller to move focus to the range title, once it is drawn —
   * after the caller itself moved the calendar (*+N more* opening a week). The
   * frame does the same after *Retry* and *Back to today*. The first value
   * moves nothing.
   */
  focusTitle?: number | undefined;
  /** What is drawn: a month table, a week, a list of days. */
  children: ReactNode;
}

/**
 * The frame of a calendar (`specs/226-department-tasks/` research R8; first
 * written as CRM's `EventCalendar`, `specs/143-crm-sales-opportunities/`
 * FR-146 – FR-150): the toolbar — *Today*, *Previous*, *Next*, the range
 * title, *Go to date*, the switch of views — the zone line, the loading,
 * empty and error states in words, and the link that skips the calendar.
 *
 * **It is given its days and draws what it is given**: it fetches nothing,
 * knows no route, and does not know what an entry is.
 *
 * Keyboard: Tab walks the toolbar and then what is drawn, in the order of the
 * document. A "Skip the calendar" link stands before the first entry, and its
 * target after the last. A control that goes away when pressed — *Retry*,
 * *Back to today* — leaves focus on the range title, which names where the
 * calendar now is, rather than on the page.
 */
export function CalendarFrame<V extends CalendarView>(props: CalendarFrameProps<V>): ReactNode {
  const { date, today, views, onNavigate, state, hasEntries, messages, onRetry, notice, toolbarExtra, timeZoneNote } =
    props;
  const TitleHeading = props.titleHeading ?? 'h2';
  const t = useTranslation('core');
  const { language } = useAppLanguage();
  const titleId = useId();
  const groupName = useId();
  const endRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [focusPending, setFocusPending] = useState(false);
  const askedFocus = useRef(props.focusTitle);

  const drawn = props.drawnView ?? props.view;
  const loading = state === 'loading';
  const empty = state === 'ready' && !hasEntries;
  const title = date === null ? null : rangeTitle(drawn, date, language);

  useEffect(() => {
    if (props.focusTitle === askedFocus.current) return;
    askedFocus.current = props.focusTitle;
    setFocusPending(true);
  }, [props.focusTitle]);

  // Kept until there is a title to take it: after a failed first read there is none until the next answer.
  useEffect(() => {
    if (!focusPending || title === null || !titleRef.current) return;
    titleRef.current.focus();
    setFocusPending(false);
  }, [focusPending, title]);

  // What the live region says. It is mounted before it has anything to say.
  const status = loading
    ? messages.loading
    : [...(empty ? [messages.empty] : []), ...(notice && state === 'ready' ? [notice] : [])].join(' ');

  return (
    <section aria-labelledby={title === null ? undefined : titleId} className="min-w-0 space-y-3">
      <div
        role="toolbar"
        aria-label={t('calendar.toolbar')}
        className="flex flex-wrap items-center gap-x-2 gap-y-3"
      >
        <Button
          variant="outline"
          className="min-h-11 sm:min-h-9"
          disabled={today === null}
          onClick={(): void => {
            if (today !== null) onNavigate(props.view, today);
          }}
        >
          {t('calendar.today')}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11 sm:min-h-9 sm:min-w-9"
          aria-label={t(`calendar.previous.${drawn}`)}
          disabled={date === null}
          onClick={(): void => {
            if (date !== null) onNavigate(props.view, shiftDate(drawn, date, -1));
          }}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11 sm:min-h-9 sm:min-w-9"
          aria-label={t(`calendar.next.${drawn}`)}
          disabled={date === null}
          onClick={(): void => {
            if (date !== null) onNavigate(props.view, shiftDate(drawn, date, 1));
          }}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
        {/* Polite: moving announces the range that is now shown. */}
        {title === null ? (
          // No range yet: an empty heading would be announced as one; the space it takes is kept.
          <span aria-hidden="true" className="mr-auto" />
        ) : (
          <TitleHeading
            ref={titleRef}
            id={titleId}
            aria-live="polite"
            tabIndex={-1}
            className="m-0 mr-auto min-w-0 rounded-sm text-lg font-semibold [overflow-wrap:anywhere] first-letter:uppercase focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          >
            {title}
          </TitleHeading>
        )}
        <GoToDate
          id={`${groupName}-goto`}
          label={t('calendar.goToDate')}
          date={date}
          today={today}
          onGo={(next): void => onNavigate(props.view, next)}
        />
        {views.length > 1 ? (
          <SegmentedRadio
            label={t('calendar.viewSwitch')}
            name={`${groupName}-view`}
            value={props.view}
            options={views.map((option) => ({ value: option, label: t(`calendar.view.${option}`) }))}
            disabled={date === null}
            onChange={(next): void => {
              if (date !== null) onNavigate(next, date);
            }}
          />
        ) : null}
        {toolbarExtra}
      </div>

      {timeZoneNote ? <p className="text-xs text-muted-foreground">{timeZoneNote}</p> : null}

      {state === 'error' ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{messages.error}</span>
            <Button
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-8"
              onClick={(): void => {
                setFocusPending(true);
                onRetry();
              }}
            >
              {t('common.action.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <div
        role="status"
        className={
          status
            ? 'flex flex-wrap items-center gap-3 rounded-md border border-dashed border-border px-4 py-3 text-sm text-muted-foreground'
            : 'sr-only'
        }
      >
        {status ? <CalendarDays aria-hidden="true" className="size-4 shrink-0" /> : null}
        <span>{status}</span>
        {empty && today !== null && date !== today ? (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={(): void => {
              setFocusPending(true);
              onNavigate(props.view, today);
            }}
          >
            {t('calendar.backToToday')}
          </Button>
        ) : null}
      </div>

      {hasEntries ? (
        <a
          href="#calendar-end"
          className="sr-only rounded-sm focus:not-sr-only focus:inline-block focus:px-2 focus:py-1 focus:text-sm focus:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(event): void => {
            event.preventDefault();
            endRef.current?.focus();
          }}
        >
          {t('calendar.skip')}
        </a>
      ) : null}

      <div aria-busy={loading}>{props.children}</div>

      <div ref={endRef} tabIndex={-1} className="sr-only">
        {t('calendar.end')}
      </div>
    </section>
  );
}
