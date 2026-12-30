import {
  addDays,
  dayKeyOf,
  localDate,
  type CalendarRange,
  type DayKey,
} from '@endora-commerce/admin-kit/components';

/**
 * What CRM's calendar adds to the shared day arithmetic
 * (`specs/143-crm-sales-opportunities/contracts/admin-surfaces.md` §1b;
 * research N-CAL9): an Event as the calendar draws it, the instants asked of
 * the server, the day an entry falls on, and the wall clock of an instant. The
 * day keys, weeks, months, views and titles are admin-kit's
 * (`specs/226-department-tasks/` research R8).
 *
 * Pure functions over the **browser's local time**, through `Date` and
 * nothing else — no date library (`plan.md` § *Complexity Tracking*).
 */

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

/**
 * What a calendar draws for one Event, whoever asked: the Calendar page maps a
 * `CalendarEvent` to it and the Events tab an `OpportunityEvent`.
 */
export interface CalendarEntry {
  id: string;
  name: string;
  allDay: boolean;
  /** UTC instants; `endsAt` is exclusive. */
  startsAt: string;
  endsAt: string;
  /** The date of an all-day Event, the same for every reader; `null` for a timed one. */
  allDayDate: DayKey | null;
  /** Where a press leads — an address inside the Admin UI. */
  /** Where the entry leads, or `null` when it opens nothing (A-4: a quote the reader may not open). */
  href: string | null;
  /** The second line of the entry's name: on the page, the Opportunity; on the tab, nothing. */
  context: string | null;
  hasReminder: boolean;
}

/**
 * The instants to ask the Calendar for: the days drawn, **one day wider on each
 * side**. An all-day Event's instants are its date in its *own* zone, so for a
 * reader far to the east or west that date can begin outside the range their
 * own grid maps to (`contracts/admin-api.md` §12d). The widest — the month
 * grid — is 44 local days, inside the contract's 45.
 */
export function requestRange(range: CalendarRange): { from: Date; to: Date } {
  return { from: localDate(addDays(range.from, -1)), to: localDate(addDays(range.to, 1)) };
}

/**
 * The day an entry is drawn on. An all-day Event is a **date** and is placed by
 * `allDayDate`, the same for every reader; a timed one is an instant and is
 * placed on the local day it starts on.
 */
export function entryDayKey(entry: Pick<CalendarEntry, 'allDay' | 'allDayDate' | 'startsAt'>): DayKey {
  if (entry.allDay && entry.allDayDate) return entry.allDayDate;
  return dayKeyOf(new Date(entry.startsAt));
}

/** All-day first, then by start, then by name and id — a total order, so a list never reshuffles. */
export function compareEntries(a: CalendarEntry, b: CalendarEntry): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  const byStart = a.allDay ? 0 : Date.parse(a.startsAt) - Date.parse(b.startsAt);
  if (byStart !== 0) return byStart;
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/** Every entry under the day it is drawn on, each day in reading order. */
export function entriesByDay(entries: readonly CalendarEntry[]): Map<DayKey, CalendarEntry[]> {
  const days = new Map<DayKey, CalendarEntry[]>();
  for (const entry of entries) {
    const key = entryDayKey(entry);
    const day = days.get(key);
    if (day) day.push(entry);
    else days.set(key, [entry]);
  }
  for (const day of days.values()) day.sort(compareEntries);
  return days;
}

/** The entries drawn on the days of `range`, in reading order. */
export function entriesInRange(
  byDay: ReadonlyMap<DayKey, readonly CalendarEntry[]>,
  range: CalendarRange,
): CalendarEntry[] {
  const found: CalendarEntry[] = [];
  for (let day = range.from; day < range.to; day = addDays(day, 1)) {
    found.push(...(byDay.get(day) ?? []));
  }
  return found;
}

/** Minutes since local midnight, by the wall clock — what an hour scale shows. */
export function minuteOfDay(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

/** `HH:mm` of an instant in local time — the value of an `<input type="time">`. */
export function timeValueOf(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `YYYY-MM-DDTHH:mm` of an instant in local time — the value of an `<input type="datetime-local">`. */
export function dateTimeValueOf(date: Date): string {
  return `${dayKeyOf(date)}T${timeValueOf(date)}`;
}
