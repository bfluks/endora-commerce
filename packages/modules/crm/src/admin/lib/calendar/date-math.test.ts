import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CALENDAR_EVENTS_MAX_RANGE_DAYS,
  CalendarEventsQuerySchema,
} from '@endora-commerce/contracts';
import { CALENDAR_VIEWS, dayKeyOf, visibleRange } from '@endora-commerce/admin-kit/components';
import {
  dateTimeValueOf,
  entriesByDay,
  entriesInRange,
  entryDayKey,
  minuteOfDay,
  requestRange,
  timeValueOf,
  type CalendarEntry,
} from './date-math.js';

/**
 * What CRM's calendar adds to the shared day arithmetic
 * (`specs/143-crm-sales-opportunities/`, User Story 22 — task T360; FR-146,
 * FR-147, FR-149): the instants asked of the server, the day an Event is drawn
 * on, and the wall clock. The cases about day keys alone moved with the
 * arithmetic to `admin/test/admin-kit/calendar-date-math.test.ts`
 * (`specs/226-department-tasks/` T100).
 *
 * Everything here is "the browser's local time", so the zone is part of each
 * case: Europe/Warsaw by default — its clocks change on the last Sundays of
 * March and October — and a far zone where a case is about a reader elsewhere.
 * Node re-reads `TZ` when it is assigned, which is what lets one file hold both.
 */

const ORIGINAL_TZ = process.env['TZ'];
const zone = (name: string): void => {
  process.env['TZ'] = name;
};

beforeEach(() => zone('Europe/Warsaw'));
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env['TZ'];
  else process.env['TZ'] = ORIGINAL_TZ;
});

let sequence = 0;
function entry(overrides: Partial<CalendarEntry> = {}): CalendarEntry {
  sequence += 1;
  return {
    id: `e${String(sequence).padStart(4, '0')}`,
    name: 'Call back',
    allDay: false,
    startsAt: '2026-10-08T08:00:00.000Z',
    endsAt: '2026-10-08T08:30:00.000Z',
    allDayDate: null,
    href: '/crm/opportunities/x?tab=events',
    context: null,
    hasReminder: false,
    ...overrides,
  };
}

describe('the wall clock', () => {
  it('reads a zone that is really the one the case names — or every case below proves nothing', () => {
    expect(new Date('2026-07-01T12:00:00Z').getHours()).toBe(14);
    zone('America/Los_Angeles');
    expect(new Date('2026-07-01T12:00:00Z').getHours()).toBe(5);
  });

  it('reads the wall clock of an instant', () => {
    const afterTheGap = new Date('2026-03-29T01:30:00Z');
    expect(minuteOfDay(afterTheGap)).toBe(3 * 60 + 30);
    expect(timeValueOf(afterTheGap)).toBe('03:30');
    expect(dateTimeValueOf(afterTheGap)).toBe('2026-03-29T03:30');
  });
});

describe('the range asked of the server', () => {
  it('is one local day wider on each side', () => {
    const { from, to } = requestRange(visibleRange('week', '2026-10-08'));
    expect(from.toISOString()).toBe('2026-10-03T22:00:00.000Z'); // 4 October 00:00 +02:00
    expect(to.toISOString()).toBe('2026-10-12T22:00:00.000Z'); // 13 October 00:00 +02:00
  });

  it('is a query the contract accepts — never over 45 days — for every view, in every month of three years', () => {
    for (const zoneName of ['Europe/Warsaw', 'Pacific/Auckland', 'America/Los_Angeles', 'UTC']) {
      zone(zoneName);
      for (let month = 0; month < 36; month += 1) {
        const date = dayKeyOf(new Date(2026, month, 15, 12));
        for (const view of CALENDAR_VIEWS) {
          const { from, to } = requestRange(visibleRange(view, date));
          const days = (to.getTime() - from.getTime()) / 86_400_000;
          expect(days, `${zoneName} ${view} ${date}`).toBeLessThanOrEqual(CALENDAR_EVENTS_MAX_RANGE_DAYS);
          const parsed = CalendarEventsQuerySchema.safeParse({
            from: from.toISOString(),
            to: to.toISOString(),
          });
          expect(parsed.success, `${zoneName} ${view} ${date}`).toBe(true);
        }
      }
    }
  });

  it('is 44 days and an hour for the month grid that holds the 25-hour day', () => {
    const { from, to } = requestRange(visibleRange('month', '2026-10-08'));
    expect(to.getTime() - from.getTime()).toBe(44 * 86_400_000 + 3_600_000);
  });
});

describe('the day an entry is drawn on', () => {
  it('places a timed entry on the local day it starts on', () => {
    expect(entryDayKey(entry({ startsAt: '2026-10-08T21:30:00.000Z', endsAt: '2026-10-08T22:30:00.000Z' }))).toBe(
      '2026-10-08', // 23:30 – 00:30 in Warsaw: the day it starts on
    );
    expect(entryDayKey(entry({ startsAt: '2026-10-08T22:30:00.000Z', endsAt: '2026-10-08T23:00:00.000Z' }))).toBe(
      '2026-10-09',
    );
  });

  it('places an all-day entry by its date, whatever zone the reader is in', () => {
    // 8 October, all day, in Warsaw: its instants are 7 October 22:00Z – 8 October 22:00Z.
    const allDay = entry({
      allDay: true,
      allDayDate: '2026-10-08',
      startsAt: '2026-10-07T22:00:00.000Z',
      endsAt: '2026-10-08T22:00:00.000Z',
    });
    for (const zoneName of ['Europe/Warsaw', 'America/Los_Angeles', 'Pacific/Auckland', 'Pacific/Kiritimati', 'UTC']) {
      zone(zoneName);
      expect(entryDayKey(allDay), zoneName).toBe('2026-10-08');
    }
    // The instants alone would have said the 7th here.
    zone('America/Los_Angeles');
    expect(dayKeyOf(new Date(allDay.startsAt))).toBe('2026-10-07');
  });

  it('places a timed entry on another day for a reader in another zone', () => {
    const late = entry({ startsAt: '2026-10-08T21:30:00.000Z', endsAt: '2026-10-08T22:00:00.000Z' });
    expect(entryDayKey(late)).toBe('2026-10-08');
    zone('Pacific/Auckland');
    expect(entryDayKey(late)).toBe('2026-10-09');
  });

  it('buckets entries by day: all-day first, then by start, the same order every time', () => {
    const morning = entry({ name: 'Morning', startsAt: '2026-10-08T06:00:00.000Z', endsAt: '2026-10-08T07:00:00.000Z' });
    const noon = entry({ name: 'Noon', startsAt: '2026-10-08T10:00:00.000Z', endsAt: '2026-10-08T11:00:00.000Z' });
    const twin = entry({ name: 'Also noon', startsAt: noon.startsAt, endsAt: noon.endsAt });
    const allDay = entry({ name: 'Fair', allDay: true, allDayDate: '2026-10-08', startsAt: '2026-10-07T22:00:00.000Z', endsAt: '2026-10-08T22:00:00.000Z' });
    const nextDay = entry({ name: 'Next', startsAt: '2026-10-09T06:00:00.000Z', endsAt: '2026-10-09T07:00:00.000Z' });
    const byDay = entriesByDay([noon, nextDay, twin, allDay, morning]);
    expect([...byDay.keys()].sort()).toEqual(['2026-10-08', '2026-10-09']);
    expect(byDay.get('2026-10-08')?.map((item) => item.name)).toEqual(['Fair', 'Morning', 'Also noon', 'Noon']);
    expect(entriesByDay([morning, allDay, twin, noon]).get('2026-10-08')?.map((item) => item.name)).toEqual([
      'Fair', 'Morning', 'Also noon', 'Noon',
    ]);
    expect(entriesInRange(byDay, { from: '2026-10-09', to: '2026-10-10' })).toEqual([nextDay]);
    expect(entriesInRange(byDay, { from: '2026-10-01', to: '2026-10-08' })).toEqual([]);
    expect(entriesInRange(byDay, { from: '2026-10-05', to: '2026-10-12' })).toHaveLength(5);
  });

  it('keeps the two 02:30s of the day a clock goes back on that one day, in order', () => {
    const first = entry({ name: 'First 02:30', startsAt: '2026-10-25T00:30:00.000Z', endsAt: '2026-10-25T00:45:00.000Z' });
    const second = entry({ name: 'Second 02:30', startsAt: '2026-10-25T01:30:00.000Z', endsAt: '2026-10-25T01:45:00.000Z' });
    expect(timeValueOf(new Date(first.startsAt))).toBe('02:30');
    expect(timeValueOf(new Date(second.startsAt))).toBe('02:30');
    expect(entriesByDay([second, first]).get('2026-10-25')?.map((item) => item.name)).toEqual([
      'First 02:30', 'Second 02:30',
    ]);
  });
});
