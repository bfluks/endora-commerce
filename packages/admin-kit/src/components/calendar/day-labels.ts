import { localDate, type DayKey } from './date-math.js';

/**
 * How a calendar writes a day, in the language on screen. Moved here from CRM's
 * calendar (`specs/226-department-tasks/` research R8); the labels of a time
 * stay with the calendar that has hours. `Intl.DateTimeFormat` objects are not
 * cheap to build and a month grid asks for 42 day numbers, so each is made once
 * per language.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(locale: string, name: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${name}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, found);
  }
  return found;
}

/** "Thursday, October 8" — a day as a heading names it. */
export function dayHeadingLabel(day: DayKey, locale: string): string {
  return formatter(locale, 'heading', { weekday: 'long', day: 'numeric', month: 'long' }).format(
    localDate(day, 12),
  );
}

/** "Thursday, October 8, 2026" — a day in full, where the year is not on screen beside it. */
export function fullDayLabel(day: DayKey, locale: string): string {
  return formatter(locale, 'full', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(localDate(day, 12));
}

/** "Thu" and "8" — what the head of a week column shows. */
export function shortWeekdayLabel(day: DayKey, locale: string): string {
  return formatter(locale, 'weekdayShort', { weekday: 'short' }).format(localDate(day, 12));
}

export function longWeekdayLabel(day: DayKey, locale: string): string {
  return formatter(locale, 'weekdayLong', { weekday: 'long' }).format(localDate(day, 12));
}

export function dayNumberLabel(day: DayKey, locale: string): string {
  return formatter(locale, 'dayNumber', { day: 'numeric' }).format(localDate(day, 12));
}
