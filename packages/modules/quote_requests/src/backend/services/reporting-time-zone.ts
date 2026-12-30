import type { ReportingTimeZonePort } from '@endora-commerce/contracts';

/**
 * `specs/225-quote-decline-reasons/` (FR-042, research R-11) — the days of the decline report and of
 * the list's period filter: `analytics.reporting_time_zone`, or `UTC` while `analytics` is off
 * (`degrades-without`). The arithmetic is CRM's and Projects', written again: a module may not
 * import another's internals.
 */
export const FALLBACK_REPORTING_TIME_ZONE = 'UTC';

export function reportingTimeZoneOf(deps: {
  present: () => boolean;
  /** Called only after `present()`. */
  port: ReportingTimeZonePort;
}): () => Promise<string> {
  return async () => (deps.present() ? deps.port.timeZone() : FALLBACK_REPORTING_TIME_ZONE);
}

const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** The wall clock of `instant` in `timeZone`, read back as if it were UTC. */
function wallClock(instant: number, timeZone: string): number {
  const parts = formatterFor(timeZone).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
}

/**
 * The first instant of a calendar day in `timeZone`. The offset is read twice: the offset at UTC
 * midnight may not be the one at the zone's midnight. Where a change of offset skips midnight, the
 * first moment the day has.
 */
export function startOfDayIn(day: string, timeZone: string): Date {
  const match = CALENDAR_DAY.exec(day);
  if (!match) throw new RangeError(`"${day}" is not a calendar date (YYYY-MM-DD).`);
  const asUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (timeZone === 'UTC') return new Date(asUtc);
  const offsetAt = (instant: number) => wallClock(instant, timeZone) - instant;
  const first = asUtc - offsetAt(asUtc);
  const second = asUtc - offsetAt(first);
  const ofTheDay = (instant: number) => Math.floor(wallClock(instant, timeZone) / MS_PER_DAY) === asUtc / MS_PER_DAY;
  const candidates = [first, second].filter(ofTheDay);
  return new Date(candidates.length > 0 ? Math.min(...candidates) : Math.max(first, second));
}

/** The day after `day`, as a calendar day. */
function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * The instants of whole days in `timeZone`, both days included: `[from 00:00, the day after to
 * 00:00)`. Either end may be open.
 */
export function closedPeriodIn(days: { from?: string | undefined; to?: string | undefined }, timeZone: string): ClosedPeriod {
  return {
    ...(days.from !== undefined ? { start: startOfDayIn(days.from, timeZone) } : {}),
    ...(days.to !== undefined ? { end: startOfDayIn(nextDay(days.to), timeZone) } : {}),
  };
}

export interface ClosedPeriod {
  /** Included. */
  readonly start?: Date;
  /** Excluded. */
  readonly end?: Date;
}
