import type { ReactNode } from 'react';
import { cn } from '../../lib/utils.js';
import { useAppLanguage } from '../../i18n/app-language-context.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { monthMatrix, sameMonth, type DayKey } from './date-math.js';
import { dayHeadingLabel, dayNumberLabel, longWeekdayLabel, shortWeekdayLabel } from './day-labels.js';

/** How many entries a day shows before it counts the rest. */
const MONTH_CELL_LIMIT = 3;

export interface CalendarMonthTableProps<T> {
  /** Any day of the month shown. */
  date: DayKey;
  /** The day it is, as the caller counts it — never asked of the browser here. */
  today: DayKey;
  /** The range's name, as the table's caption. */
  caption: string;
  /** A day's entries, in the order they are drawn. */
  entriesOf: (day: DayKey) => readonly T[];
  /** One entry, as the caller draws it. */
  renderEntry: (entry: T) => ReactNode;
  /** A stable key of an entry. */
  entryKey: (entry: T) => string;
  /** How many entries a day shows before "+N more"; three by default. */
  limit?: number | undefined;
  /** "+N more" was pressed on a day. */
  onMore: (day: DayKey) => void;
  /** The accessible name of "+N more", in the caller's terms: "2 more events on Thursday, October 8 — open that day". */
  moreLabel: (count: number, date: string) => string;
  /** Draws placeholders and no entry. */
  loading?: boolean | undefined;
  /**
   * The caller does not know every entry from `from` on — its answer was cut
   * short. On those days no count is exact, so none is written: the day of
   * `from` says `partial` on a control that does what "+N more" does, and every
   * later day says `unknown` in place of an empty cell.
   */
  incomplete?: IncompleteDays | undefined;
}

/** What a month says on days whose entries are not all known (`CalendarMonthTableProps.incomplete`). */
export interface IncompleteDays {
  /** The first day whose entries are not all known. */
  from: DayKey;
  /** The words on the first such day: "Not all shown". */
  partial: string;
  /** Its accessible name, given the day as a heading names it: "Thursday, October 8: not all tasks are shown — open that week". */
  partialLabel: (date: string) => string;
  /** The words on each later day: "Not shown". */
  unknown: string;
}

/**
 * The month (`specs/226-department-tasks/` research R8; first written as CRM's
 * month, `specs/143-crm-sales-opportunities/` research N-CAL10): **a real
 * table**. Seven column headers and six rows of days from Monday, so a screen
 * reader's own table navigation says "Thursday, 8" with nothing added here.
 *
 * A cell does nothing — only its entries and its "+N more" do — so no cell is a
 * focus stop and there is no arrow-key grid: 42 inert stops would be slower,
 * not more accessible. Tab walks the entries in the order of the calendar.
 *
 * Today is a filled disc **and** the word; a day of a neighbouring month is
 * muted and still readable.
 */
export function CalendarMonthTable<T>(props: CalendarMonthTableProps<T>): ReactNode {
  const { date, today, caption, entriesOf, renderEntry, entryKey, onMore, moreLabel, loading = false, incomplete } = props;
  const limit = props.limit ?? MONTH_CELL_LIMIT;
  const t = useTranslation('core');
  const { language } = useAppLanguage();
  const weeks = monthMatrix(date);
  const firstWeek = weeks[0] ?? [];

  return (
    <table className="w-full table-fixed border-collapse text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {firstWeek.map((day) => (
            <th
              key={day}
              scope="col"
              className="border border-border bg-muted/50 px-2 py-1.5 text-left text-xs font-medium text-muted-foreground"
            >
              <abbr title={longWeekdayLabel(day, language)} className="no-underline">
                {shortWeekdayLabel(day, language)}
              </abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week, row) => (
          <tr key={week[0]}>
            {week.map((day, column) => {
              const isToday = day === today;
              const outside = !sameMonth(day, date);
              const entries = entriesOf(day);
              const shown = entries.slice(0, limit);
              const more = Math.max(0, entries.length - limit);
              const partial = incomplete !== undefined && day === incomplete.from;
              const unknown = incomplete !== undefined && day > incomplete.from;
              return (
                <td
                  key={day}
                  className={cn(
                    'h-28 border border-border p-1 align-top',
                    outside && 'bg-muted/40',
                  )}
                >
                  <time
                    dateTime={day}
                    aria-current={isToday ? 'date' : undefined}
                    className={cn(
                      'mb-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs tabular-nums',
                      isToday
                        ? 'bg-primary font-semibold text-primary-foreground'
                        : outside
                          ? 'text-muted-foreground'
                          : 'text-foreground',
                    )}
                  >
                    {dayNumberLabel(day, language)}
                  </time>
                  {isToday ? <span className="sr-only">{t('calendar.today')}</span> : null}
                  {loading ? (
                    // A scatter that is the same on every render: no layout shift, no random.
                    (row * 7 + column) % 4 === 1 ? (
                      <span
                        aria-hidden="true"
                        className="block h-5 animate-pulse rounded-sm bg-muted motion-reduce:animate-none"
                      />
                    ) : null
                  ) : shown.length > 0 ? (
                    <ul className="m-0 list-none space-y-0.5 p-0">
                      {shown.map((entry) => (
                        <li key={entryKey(entry)}>{renderEntry(entry)}</li>
                      ))}
                    </ul>
                  ) : null}
                  {!loading && partial ? (
                    <button
                      type="button"
                      className="mt-0.5 min-h-6 w-full rounded-sm px-1.5 text-left text-xs font-medium text-muted-foreground underline-offset-2 hover:bg-accent hover:text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={incomplete.partialLabel(dayHeadingLabel(day, language))}
                      onClick={(): void => onMore(day)}
                    >
                      {incomplete.partial}
                    </button>
                  ) : null}
                  {!loading && unknown && shown.length === 0 ? (
                    <span className="block px-1.5 text-xs text-muted-foreground">{incomplete.unknown}</span>
                  ) : null}
                  {!loading && !partial && !unknown && more > 0 ? (
                    <button
                      type="button"
                      className="mt-0.5 min-h-6 w-full rounded-sm px-1.5 text-left text-xs font-medium text-muted-foreground underline-offset-2 hover:bg-accent hover:text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={moreLabel(more, dayHeadingLabel(day, language))}
                      onClick={(): void => onMore(day)}
                    >
                      {t('calendar.more', { count: more })}
                    </button>
                  ) : null}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
