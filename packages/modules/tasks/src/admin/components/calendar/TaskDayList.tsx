import { useId, type ReactNode } from 'react';
import { useAppLanguage, useTranslation, useTranslationContext } from '@endora-commerce/admin-kit/i18n';
import { dayHeadingLabel, type DayKey } from '@endora-commerce/admin-kit/components';

export interface TaskDayListProps<T> {
  /** The days in order. */
  days: readonly DayKey[];
  /** The day it is in the Tasks zone; `null` while not known. */
  today: DayKey | null;
  entriesOf: (day: DayKey) => readonly T[];
  entryKey: (entry: T) => string;
  renderEntry: (entry: T) => ReactNode;
  /** A day without tasks is listed and says so (a week), or left out (a month). */
  showEmptyDays: boolean;
  /** The level of a day's heading: one under the range title's. */
  dayHeading: 'h3' | 'h4';
  loading: boolean;
  /**
   * The first day whose tasks are not all known — the answer was cut at 500.
   * Its heading says so instead of counting; a later day listed says its tasks
   * are not shown instead of *No tasks*; a list of only the days with tasks
   * ends with a line that the days after it are not shown.
   */
  incompleteFrom?: DayKey | null;
}

/**
 * The calendar where its own width is too small for a grid (FR-041; User Story 4 scenario 7): **a list of
 * days**, each a section under a heading that names the day and counts its
 * tasks, holding one list in the order of time. Nothing has a width of its own,
 * so nothing scrolls sideways, and every entry is a 44 px target.
 *
 * The week lists its seven days, an empty one saying *No tasks*; the month lists
 * only the days of that month that have tasks, as thirty headings would bury them.
 */
export function TaskDayList<T>(props: TaskDayListProps<T>): ReactNode {
  const {
    days,
    today,
    entriesOf,
    entryKey,
    renderEntry,
    showEmptyDays,
    dayHeading: DayHeading,
    loading,
    incompleteFrom = null,
  } = props;
  const t = useTranslation('tasks');
  const tCore = useTranslation('core');
  const { tPlural } = useTranslationContext();
  const { language } = useAppLanguage();
  const idPrefix = useId();

  if (loading) {
    return (
      <div aria-hidden="true" className="space-y-4">
        {[0, 1, 2].map((group) => (
          <div key={group} className="space-y-2">
            <span className="block h-4 w-40 animate-pulse rounded-sm bg-muted motion-reduce:animate-none" />
            <span className="block h-14 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
          </div>
        ))}
      </div>
    );
  }

  const listed = showEmptyDays
    ? days
    : days.filter((day) => entriesOf(day).length > 0 || (incompleteFrom !== null && day === incompleteFrom));
  // A list of only the days with tasks cannot show a later day's not being known by its heading.
  const unknownAfter = !showEmptyDays && incompleteFrom !== null && days.some((day) => day > incompleteFrom);
  const countOf = (day: DayKey, count: number): string => {
    if (incompleteFrom !== null && day >= incompleteFrom) {
      return t(day === incompleteFrom ? 'calendar.day.partial' : 'calendar.day.unknown');
    }
    return count > 0 ? tPlural('tasks', 'calendar.day.count', count) : t('calendar.day.none');
  };

  return (
    <div className="space-y-5">
      {listed.map((day) => {
        const entries = entriesOf(day);
        const headingId = `${idPrefix}-${day}`;
        return (
          <section key={day} aria-labelledby={headingId}>
            <DayHeading id={headingId} className="mb-2 flex flex-wrap items-baseline gap-2 text-sm font-semibold">
              <time dateTime={day} className="first-letter:uppercase">
                {dayHeadingLabel(day, language)}
              </time>
              {day === today ? (
                <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                  {tCore('calendar.today')}
                </span>
              ) : null}
              <span className="text-xs font-normal text-muted-foreground">{countOf(day, entries.length)}</span>
            </DayHeading>
            {entries.length > 0 ? (
              <ul className="m-0 list-none space-y-1.5 p-0">
                {entries.map((entry) => (
                  <li key={entryKey(entry)}>{renderEntry(entry)}</li>
                ))}
              </ul>
            ) : null}
          </section>
        );
      })}
      {unknownAfter ? <p className="m-0 text-sm text-muted-foreground">{t('calendar.day.unknownAfter')}</p> : null}
    </div>
  );
}
