/**
 * A calendar's date arithmetic over day keys — weeks, months, the days a view
 * draws, a step back or forward, and the range's title. Moved here from CRM's
 * calendar (`specs/143-crm-sales-opportunities/contracts/admin-surfaces.md`
 * §1b, research N-CAL9) so that every calendar of the Admin UI counts days the
 * same way (`specs/226-department-tasks/` research R8). It knows nothing of
 * what a calendar shows on a day.
 *
 * Pure functions over the **browser's local time**, through `Date` and
 * `Intl.DateTimeFormat` and nothing else — no date library. A day is named by
 * its `YYYY-MM-DD` key and every step between days goes through the `Date`
 * constructor's own calendar, never through a multiple of 24 hours: the two
 * days a year a clock changes are 23 and 25 hours long, and a week that
 * contains one is not 168 hours.
 *
 * Nothing here asks what day it is: a calendar is told its today.
 */

/** A calendar day, `YYYY-MM-DD`. */
export type DayKey = string;

export const CALENDAR_VIEWS = ['month', 'week', 'day', 'agenda'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

/** How many days the agenda lists from its anchor. */
export const AGENDA_DAYS = 30;

/** Rows of the month grid: six, so its height never changes between months. */
export const MONTH_ROWS = 6;

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

/** The local calendar day an instant falls on. */
export function dayKeyOf(date: Date): DayKey {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parts(key: DayKey): [year: number, month: number, day: number] {
  const match = DAY_KEY.exec(key);
  if (!match) throw new RangeError(`Not a day key: ${key}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Whether a string names a day that exists (`2026-02-30` does not). */
export function isDayKey(value: string | null | undefined): value is DayKey {
  if (!value) return false;
  const match = DAY_KEY.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/**
 * A moment on a local day — midnight by default. Where the zone's clock skips
 * midnight itself, `Date` answers the first moment that exists, which is still
 * that day.
 */
export function localDate(key: DayKey, hours = 0, minutes = 0): Date {
  const [year, month, day] = parts(key);
  return new Date(year, month - 1, day, hours, minutes);
}

/** The day `amount` days after (or before) `key`, by the calendar. */
export function addDays(key: DayKey, amount: number): DayKey {
  const [year, month, day] = parts(key);
  return dayKeyOf(new Date(year, month - 1, day + amount, 12));
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: DayKey, to: DayKey): number {
  const [fromYear, fromMonth, fromDay] = parts(from);
  const [toYear, toMonth, toDay] = parts(to);
  return Math.round(
    (Date.UTC(toYear, toMonth - 1, toDay) - Date.UTC(fromYear, fromMonth - 1, fromDay)) / 86_400_000,
  );
}

/**
 * The Monday of the week holding `key`. Monday first in both languages: ISO
 * 8601, Poland and a business week.
 */
export function weekStart(key: DayKey): DayKey {
  const weekday = localDate(key, 12).getDay(); // 0 = Sunday
  return addDays(key, -((weekday + 6) % 7));
}

/** `count` consecutive days from `from`. */
export function daysFrom(from: DayKey, count: number): DayKey[] {
  return Array.from({ length: count }, (_, index) => addDays(from, index));
}

/** The seven days of the week holding `key`, Monday first. */
export function weekDays(key: DayKey): DayKey[] {
  return daysFrom(weekStart(key), 7);
}

/** The first day of the month holding `key`. */
export function monthStart(key: DayKey): DayKey {
  const [year, month] = parts(key);
  return `${pad(year, 4)}-${pad(month)}-01`;
}

/** Whether two days are in the same month of the same year. */
export function sameMonth(a: DayKey, b: DayKey): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

/** The month grid: six weeks of seven days from the Monday on or before the 1st. */
export function monthMatrix(key: DayKey): DayKey[][] {
  const first = weekStart(monthStart(key));
  return Array.from({ length: MONTH_ROWS }, (_, row) => daysFrom(addDays(first, row * 7), 7));
}

/**
 * The days a view draws: `from` included, `to` **excluded** — unlike `./lib`'s
 * `DayRange` of a report, whose `to` is included.
 */
export interface CalendarRange {
  from: DayKey;
  to: DayKey;
}

export function visibleRange(view: CalendarView, date: DayKey): CalendarRange {
  switch (view) {
    case 'month': {
      const from = weekStart(monthStart(date));
      return { from, to: addDays(from, MONTH_ROWS * 7) };
    }
    case 'week': {
      const from = weekStart(date);
      return { from, to: addDays(from, 7) };
    }
    case 'day':
      return { from: date, to: addDays(date, 1) };
    case 'agenda':
      return { from: date, to: addDays(date, AGENDA_DAYS) };
  }
}

/** Whether `outer` holds every day of `inner`. */
export function rangeCovers(outer: CalendarRange, inner: CalendarRange): boolean {
  return outer.from <= inner.from && inner.to <= outer.to;
}

/**
 * The anchor one step before or after: a month, a week, a day, or the agenda's
 * thirty days. A month step keeps the day of the month where the month has it
 * (the 31st steps to the 30th or the 28th, not into the month after).
 */
export function shiftDate(view: CalendarView, date: DayKey, direction: -1 | 1): DayKey {
  switch (view) {
    case 'month': {
      const [year, month, day] = parts(date);
      const target = new Date(year, month - 1 + direction, 1, 12);
      const length = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate();
      return `${pad(target.getFullYear(), 4)}-${pad(target.getMonth() + 1)}-${pad(Math.min(day, length))}`;
    }
    case 'week':
      return addDays(date, 7 * direction);
    case 'day':
      return addDays(date, direction);
    case 'agenda':
      return addDays(date, AGENDA_DAYS * direction);
  }
}

/** The range a view shows, in words: "October 2026", "5 – 11 October 2026". */
export function rangeTitle(view: CalendarView, date: DayKey, locale: string): string {
  if (view === 'month') {
    return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
      localDate(date, 12),
    );
  }
  if (view === 'day') {
    return new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(localDate(date, 12));
  }
  const { from, to } = visibleRange(view, date);
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatRange(localDate(from, 12), localDate(addDays(to, -1), 12));
}
