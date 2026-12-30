import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CALENDAR_EVENTS_MAX_RESULTS } from '@endora-commerce/contracts';
import { useAppLanguage, useTranslation } from '@endora-commerce/admin-kit/i18n';
import {
  CalendarFrame,
  dayKeyOf,
  rangeTitle,
  visibleRange,
  weekDays,
  type CalendarView,
  type DayKey,
} from '@endora-commerce/admin-kit/components';
import { entriesByDay, entriesInRange, type CalendarEntry } from '../../lib/calendar/date-math.js';
import { timeZoneLabel } from '../../lib/calendar/format.js';
import { useNarrowScreen } from '@endora-commerce/admin-kit/lib';
import { AgendaView } from './AgendaView.js';
import { MonthView } from './MonthView.js';
import { WeekView } from './WeekView.js';

/**
 * The view a width draws. Under 640 px the calendar **is** the agenda,
 * whatever was asked (FR-150): seven columns at 390 px are 50 px of clipped
 * text and a sideways scroll, and a list of days is what every phone calendar
 * shows (Jakob's Law). The asked view is kept — in the address, in the state —
 * so the same link opens as a month again on a wide screen.
 */
export function effectiveView(view: CalendarView, narrow: boolean): CalendarView {
  return narrow ? 'agenda' : view;
}

/** The current time, re-read every half minute — for today's mark and the current-time line. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return (): void => window.clearInterval(timer);
  }, []);
  return now;
}

export interface EventCalendarProps {
  events: readonly CalendarEntry[];
  /** Controlled: the parent owns the address (the page) or the state (the tab). */
  view: CalendarView;
  /** The anchor day, controlled. */
  date: DayKey;
  /** Which views the switch offers, in the order drawn. */
  views: readonly CalendarView[];
  onNavigate: (view: CalendarView, date: DayKey) => void;
  state: 'loading' | 'ready' | 'error';
  onRetry: () => void;
  /** The server cut the answer: the range holds more than it returned. */
  truncated?: boolean;
  /** Controls the parent adds to the toolbar — the page's *Mine / All*. */
  toolbarExtra?: ReactNode;
  /** The level of the range title; a day is one under it. */
  titleHeading?: 'h2' | 'h3';
}

/**
 * The calendar (`specs/143-crm-sales-opportunities/contracts/admin-surfaces.md`
 * §1b; FR-146 – FR-150), used twice: by the Calendar page with every Event the
 * caller may see, and by an Opportunity's Events tab with its own.
 *
 * **It is given its Events and draws them** — it fetches nothing and knows no
 * route. The toolbar, the states in words and the skip link are admin-kit's
 * `CalendarFrame` (`specs/226-department-tasks/` research R8); the geometry is
 * `lib/calendar/layout.ts`; this file is CRM's words, the day it is, and the
 * choice of view.
 *
 * Keyboard: Tab walks the toolbar and then the entries in the order of the
 * document, which in every view is the order of time. Each day is a heading.
 * A "Skip the calendar" link stands before the first entry.
 */
export function EventCalendar(props: EventCalendarProps): ReactNode {
  const { events, date, views, onNavigate, state, onRetry, truncated = false, toolbarExtra } = props;
  const TitleHeading = props.titleHeading ?? 'h2';
  const dayHeading = TitleHeading === 'h2' ? 'h3' : 'h4';
  const t = useTranslation('crm');
  const { language } = useAppLanguage();
  const narrow = useNarrowScreen();
  const now = useNow();
  const today = dayKeyOf(now);

  const view = effectiveView(props.view, narrow);
  const { from, to } = visibleRange(view, date);
  const byDay = useMemo(() => entriesByDay(events), [events]);
  const shown = useMemo(() => entriesInRange(byDay, { from, to }), [byDay, from, to]);
  const loading = state === 'loading';

  return (
    <CalendarFrame
      // Under 640 px the agenda is the only view: no switch.
      views={narrow ? [] : views}
      view={props.view}
      drawnView={view}
      date={date}
      today={today}
      onNavigate={onNavigate}
      state={state}
      hasEntries={shown.length > 0}
      messages={{ loading: t('calendar.loading'), empty: t('calendar.empty'), error: t('calendar.error') }}
      onRetry={onRetry}
      notice={truncated ? t('calendar.truncated', { count: CALENDAR_EVENTS_MAX_RESULTS }) : undefined}
      toolbarExtra={toolbarExtra}
      timeZoneNote={t('calendar.timeZone', { zone: timeZoneLabel(language, now) })}
      titleHeading={TitleHeading}
    >
      {view === 'month' ? (
        <MonthView
          date={date}
          today={today}
          byDay={byDay}
          caption={rangeTitle(view, date, language)}
          loading={loading}
          onMore={(day): void => onNavigate(views.includes('day') ? 'day' : 'week', day)}
        />
      ) : view === 'agenda' ? (
        <AgendaView date={date} today={today} byDay={byDay} loading={loading} dayHeading={dayHeading} />
      ) : (
        <WeekView
          days={view === 'day' ? [date] : weekDays(date)}
          today={today}
          now={now}
          byDay={byDay}
          loading={loading}
          dayHeading={dayHeading}
        />
      )}
    </CalendarFrame>
  );
}
