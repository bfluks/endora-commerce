import type { ReactNode } from 'react';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { CalendarMonthTable, type DayKey } from '@endora-commerce/admin-kit/components';
import type { CalendarEntry } from '../../lib/calendar/date-math.js';
import { EventChip } from './EventChip.js';

export interface MonthViewProps {
  /** Any day of the month shown. */
  date: DayKey;
  today: DayKey;
  byDay: ReadonlyMap<DayKey, readonly CalendarEntry[]>;
  /** The range's name, as the table's caption. */
  caption: string;
  loading: boolean;
  /** "+N more" was pressed on a day. */
  onMore: (day: DayKey) => void;
}

const NO_ENTRIES: readonly CalendarEntry[] = [];

/**
 * The month (research N-CAL10): admin-kit's `CalendarMonthTable`
 * (`specs/226-department-tasks/` research R8) drawing each Event as a compact
 * chip. A day's Events arrive in reading order — all-day first, then by start
 * (`entriesByDay`) — so the three a cell shows are the first three of the day.
 */
export function MonthView(props: MonthViewProps): ReactNode {
  const { date, today, byDay, caption, loading, onMore } = props;
  const t = useTranslation('crm');
  return (
    <CalendarMonthTable<CalendarEntry>
      date={date}
      today={today}
      caption={caption}
      loading={loading}
      entriesOf={(day): readonly CalendarEntry[] => byDay.get(day) ?? NO_ENTRIES}
      entryKey={(entry): string => entry.id}
      renderEntry={(entry): ReactNode => <EventChip entry={entry} variant="compact" />}
      moreLabel={(count, day): string => t('calendar.moreLabel', { count, date: day })}
      onMore={onMore}
    />
  );
}
