import { describe, expect, it } from 'vitest';
import { TaskCalendarQuerySchema } from '@endora-commerce/contracts';
import { TaskCalendarService } from './calendar-service.js';

/**
 * Which week a read without a range answers (`specs/226-department-tasks/`
 * FR-034, FR-036): the week of today **in the Tasks zone**. The clock is
 * stopped half an hour either side of a Monday's midnight in UTC, where the
 * Tasks zone's day and the UTC day are different days; the rows themselves are
 * the integration test's (`backend/test/integration/tasks/calendar.test.ts`).
 */
describe('TaskCalendarService — the range of a read without one', () => {
  async function weekAsked(timeZone: string, now: string): Promise<{ from: string; to: string; today: string }> {
    let asked: { from: string; to: string } | null = null;
    const service = new TaskCalendarService({
      tasks: {
        dueBetween: async (read) => {
          asked = { from: read.from, to: read.to };
          const none = Object.fromEntries(Object.keys(read.counts).map((kind) => [kind, 0]));
          return { items: [], more: false, counts: none as Record<keyof typeof read.counts, number> };
        },
      },
      timeZone: async () => timeZone,
      now: () => new Date(now),
    });
    const answer = await service.read(TaskCalendarQuerySchema.parse({ view: 'week' }), 'en');
    expect(asked).toEqual({ from: answer.from, to: answer.to });
    return { from: answer.from, to: answer.to, today: answer.today };
  }

  it('answers the week of the Tasks zone\'s today when UTC is still on Sunday', async () => {
    // Sunday 3 January 2027, 23:30 UTC — Monday 00:30 in Warsaw.
    expect(await weekAsked('Europe/Warsaw', '2027-01-03T23:30:00Z')).toEqual({
      today: '2027-01-04',
      from: '2027-01-04',
      to: '2027-01-10',
    });
  });

  it('answers the week of the Tasks zone\'s today when UTC is already on Monday', async () => {
    // Monday 4 January 2027, 00:30 UTC — Sunday 16:30 in Los Angeles.
    expect(await weekAsked('America/Los_Angeles', '2027-01-04T00:30:00Z')).toEqual({
      today: '2027-01-03',
      from: '2026-12-28',
      to: '2027-01-03',
    });
  });
});
