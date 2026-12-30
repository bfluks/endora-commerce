import type { ReactNode } from 'react';
import { cn } from '@endora-commerce/admin-kit/lib';
import { useAppLanguage, useTranslation } from '@endora-commerce/admin-kit/i18n';
import {
  dayNumberLabel,
  longWeekdayLabel,
  shortWeekdayLabel,
  type DayKey,
} from '@endora-commerce/admin-kit/components';

export interface TaskWeekProps<T> {
  /** The seven days, Monday first. */
  days: readonly DayKey[];
  /** The day it is in the Tasks zone, as the server said; `null` while not known. */
  today: DayKey | null;
  /** The range's name, as the table's caption. */
  caption: string;
  /** A day's entries, in the server's order: no time first, then by time. */
  entriesOf: (day: DayKey) => readonly T[];
  entryKey: (entry: T) => string;
  renderEntry: (entry: T) => ReactNode;
  /** Draws placeholders and no entry. */
  loading: boolean;
  /**
   * The first day whose tasks are not all known — the answer was cut at 500.
   * That day says so under its tasks, and each later day says its tasks are
   * not shown instead of *No tasks*.
   */
  incompleteFrom?: DayKey | null;
}

/**
 * The week of tasks (`contracts/admin-ui.md` §6): **a real table** of seven
 * days, a column header each and no hours — a task has a due moment and no
 * length (FR-035). A screen reader's table navigation says "Wednesday 14"
 * above each cell. A day shows every task it has, in the order of time, so
 * the order of the document is the order of the day.
 *
 * Today is a filled disc **and** the word, as in the month.
 *
 * Under a cut answer a day is never called empty when it may not be: from
 * `incompleteFrom` on, each day says in words that its tasks are not all
 * shown, or not shown.
 */
export function TaskWeek<T>(props: TaskWeekProps<T>): ReactNode {
  const { days, today, caption, entriesOf, entryKey, renderEntry, loading, incompleteFrom = null } = props;
  const t = useTranslation('tasks');
  const tCore = useTranslation('core');
  const { language } = useAppLanguage();

  return (
    <table className="w-full table-fixed border-collapse text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {days.map((day) => {
            const isToday = day === today;
            return (
              <th
                key={day}
                scope="col"
                className="border border-border bg-muted/50 px-2 py-1.5 text-left text-xs font-medium text-muted-foreground"
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  <abbr title={longWeekdayLabel(day, language)} className="no-underline">
                    {shortWeekdayLabel(day, language)}
                  </abbr>
                  <time
                    dateTime={day}
                    aria-current={isToday ? 'date' : undefined}
                    className={cn(
                      'inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 tabular-nums',
                      isToday ? 'bg-primary font-semibold text-primary-foreground' : 'text-foreground',
                    )}
                  >
                    {dayNumberLabel(day, language)}
                  </time>
                  {isToday ? <span className="sr-only">{tCore('calendar.today')}</span> : null}
                </span>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        <tr>
          {days.map((day, column) => {
            const entries = entriesOf(day);
            const partial = incompleteFrom !== null && day === incompleteFrom;
            const unknown = incompleteFrom !== null && day > incompleteFrom;
            return (
              <td key={day} className={cn('h-40 border border-border p-1 align-top', day === today && 'bg-primary/5')}>
                {loading ? (
                  column % 3 === 1 ? (
                    <span aria-hidden="true" className="block h-14 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
                  ) : null
                ) : (
                  <>
                    {entries.length > 0 ? (
                      <ul className="m-0 list-none space-y-1 p-0">
                        {entries.map((entry) => (
                          <li key={entryKey(entry)}>{renderEntry(entry)}</li>
                        ))}
                      </ul>
                    ) : null}
                    {partial || unknown ? (
                      <p className="m-0 mt-1 px-1 text-xs text-muted-foreground">
                        {t(partial ? 'calendar.day.partial' : 'calendar.day.unknown')}
                      </p>
                    ) : entries.length === 0 ? (
                      <span className="sr-only">{t('calendar.day.none')}</span>
                    ) : null}
                  </>
                )}
              </td>
            );
          })}
        </tr>
      </tbody>
    </table>
  );
}
