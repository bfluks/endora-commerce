import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TaskCalendarResponseSchema,
  TaskDetailResponseSchema,
  type TaskCalendar,
  type TaskListResponse,
} from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { seedCrmAdmin, seedCrmOrganization, seedCrmSalesRep } from '../../helpers/seed-crm.js';
import { tapStatements } from '../../helpers/statement-tap.js';

/**
 * `GET /tasks/calendar` (`specs/226-department-tasks/` User Story 4,
 * `contracts/admin-api.md` §4, T205–T206) on a real database.
 *
 * Every Task this file writes carries one of its tokens in its title, and every
 * read names that token (`q`), so Tasks of other files on the same database
 * never enter an item or a count. The days used are in 2041 — never today, never
 * overdue — except the overdue ones, which are in 2020; nothing depends on the
 * day the file runs. The process runs in another zone than the Tasks zone for
 * the whole file, so a day or a time worked out in the process's zone shows.
 */
describe('tasks — the calendar (226 US4)', () => {
  let h: BackendServerHandle;
  type Person = { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  let reader: Person;
  let other: Person;
  const admin = { b2b_session: 'stub-admin-session' };
  const API = '/api/v1/admin/tasks';
  const fresh = (prefix: string) => `${prefix}${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const token = fresh('cal');
  const tokens: string[] = [token];
  const processZone = process.env.TZ;
  let originalZone: string;

  async function setZone(timeZone: string): Promise<void> {
    const response = await h.app.inject({ method: 'PUT', url: `${API}/settings/time-zone`, cookies: admin, payload: { timeZone } });
    expect(response.statusCode, response.body).toBe(200);
  }

  async function create(cookies: Person['cookies'], body: Record<string, unknown>): Promise<string> {
    const response = await h.app.inject({ method: 'POST', url: API, cookies, payload: body });
    expect(response.statusCode, response.body).toBe(201);
    return TaskDetailResponseSchema.parse(response.json()).data.id;
  }

  async function calendar(query: string, cookies: Person['cookies'] = reader.cookies): Promise<TaskCalendar> {
    const response = await h.app.inject({ method: 'GET', url: `${API}/calendar?${query}`, cookies });
    expect(response.statusCode, `${query}: ${response.body}`).toBe(200);
    return TaskCalendarResponseSchema.parse(response.json()).data;
  }

  /** Every id the list answers under `query`, across pages. */
  async function listed(query: string, cookies: Person['cookies'] = reader.cookies): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 20; guard += 1) {
      const response = await h.app.inject({
        method: 'GET',
        url: `${API}?${query}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        cookies,
      });
      expect(response.statusCode, response.body).toBe(200);
      const page = response.json() as TaskListResponse;
      ids.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      if (!cursor) return ids;
    }
    throw new Error('the list did not end');
  }

  /** The calendar day of `now` in `timeZone`, worked out here rather than by the code under test. */
  function dayIn(timeZone: string, now: Date): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }

  const utcDay = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  const plusDays = (day: string, n: number) => new Date(utcDay(day) + n * 86_400_000).toISOString().slice(0, 10);
  const weekday = (day: string) => new Date(utcDay(day)).getUTCDay();

  /** Rows inserted in one statement, published, open, due on `dueOn`, created by `creator`. */
  async function bulk(tag: string, count: number, dueOn: string, creator: string): Promise<void> {
    await h.em().getConnection().execute(
      `insert into "tasks" ("id", "number", "title", "status", "due_on", "created_by_admin_user_id", "published_at", "created_at", "updated_at")
       select gen_random_uuid(), 'TSK-C' || ? || '-' || lpad(g::text, 4, '0'), ? || ' bulk ' || g, 'todo', ?::date, ?, now(), now(), now()
         from generate_series(1, ?) g`,
      [tag, tag, dueOn, creator, count],
    );
  }

  beforeAll(async () => {
    process.env.TZ = 'America/Los_Angeles';
    h = await setupBackendServer();
    reader = await seedCrmAdmin(h.em(), 'cal-reader', ['tasks:read', 'tasks:write']);
    other = await seedCrmAdmin(h.em(), 'cal-other', ['tasks:read', 'tasks:write']);
    const zone = await h.app.inject({ method: 'GET', url: `${API}/settings/time-zone`, cookies: admin });
    originalZone = (zone.json() as { data: { timeZone: string } }).data.timeZone;
    await setZone('Europe/Warsaw');
  });

  afterAll(async () => {
    await setZone(originalZone);
    for (const tag of tokens) {
      await h.em().getConnection().execute(`delete from "tasks" where "title" like ?`, [`%${tag}%`]);
    }
    reader.undo();
    other.undo();
    await teardownBackendServer(h);
    if (processZone === undefined) delete process.env.TZ;
    else process.env.TZ = processZone;
  });

  describe('days and times in the Tasks zone (FR-035, FR-036)', () => {
    const at = {} as Record<'late' | 'early' | 'untimed' | 'nine' | 'two', string>;

    beforeAll(async () => {
      // 23:30 and, an hour later, 00:30 of the next day in Warsaw (CET); both 13 March in Los Angeles.
      at.late = await create(reader.cookies, { title: `${token} late`, dueAt: '2041-03-13T22:30:00.000Z' });
      at.early = await create(reader.cookies, { title: `${token} early`, dueAt: '2041-03-13T23:30:00.000Z' });
      // Created in the reverse of the expected order, so the numbers do not order them by accident.
      at.two = await create(reader.cookies, { title: `${token} two`, dueAt: '2041-03-12T13:00:00.000Z' });
      at.nine = await create(reader.cookies, { title: `${token} nine`, dueAt: '2041-03-12T08:00:00.000Z' });
      at.untimed = await create(reader.cookies, { title: `${token} untimed`, dueOn: '2041-03-12' });
    });

    it('puts a Task due 23:30 and one due 00:30 on the days the due filter finds them on, not the process\'s', async () => {
      const week = await calendar(`q=${token}&from=2041-03-11&to=2041-03-17`);
      const byId = new Map(week.items.map((item) => [item.id, item]));
      expect(byId.get(at.late)).toMatchObject({ dueOn: '2041-03-13', dueTime: '23:30' });
      expect(byId.get(at.early)).toMatchObject({ dueOn: '2041-03-14', dueTime: '00:30' });
      for (const item of week.items) {
        expect(await listed(`q=${token}&dueFrom=${item.dueOn}&dueTo=${item.dueOn}`)).toContain(item.id);
      }
    });

    it('orders a day: no time first, then by time', async () => {
      const day = await calendar(`q=${token}&from=2041-03-12&to=2041-03-12`);
      expect(day.items.map((item) => item.id)).toEqual([at.untimed, at.nine, at.two]);
      expect(day.items.map((item) => item.dueTime)).toEqual([null, '09:00', '14:00']);
    });

    it('holds each Task once, on its day, in a week and a month with a change of the clocks', async () => {
      // Spring: 31 March 2041, 02:00 CET becomes 03:00 CEST.
      const spring = {
        [await create(reader.cookies, { title: `${token} s1`, dueAt: '2041-03-30T22:30:00.000Z' })]: ['2041-03-30', '23:30'],
        [await create(reader.cookies, { title: `${token} s2`, dueAt: '2041-03-30T23:30:00.000Z' })]: ['2041-03-31', '00:30'],
        [await create(reader.cookies, { title: `${token} s3`, dueAt: '2041-03-31T01:30:00.000Z' })]: ['2041-03-31', '03:30'],
        [await create(reader.cookies, { title: `${token} s4`, dueAt: '2041-03-31T21:30:00.000Z' })]: ['2041-03-31', '23:30'],
      };
      // Autumn: 27 October 2041, 03:00 CEST becomes 02:00 CET — 02:30 happens twice.
      const autumn = {
        [await create(reader.cookies, { title: `${token} a1`, dueAt: '2041-10-26T21:30:00.000Z' })]: ['2041-10-26', '23:30'],
        [await create(reader.cookies, { title: `${token} a2`, dueAt: '2041-10-27T00:30:00.000Z' })]: ['2041-10-27', '02:30'],
        [await create(reader.cookies, { title: `${token} a3`, dueAt: '2041-10-27T01:30:00.000Z' })]: ['2041-10-27', '02:30'],
        [await create(reader.cookies, { title: `${token} a4`, dueAt: '2041-10-27T22:30:00.000Z' })]: ['2041-10-27', '23:30'],
      };
      const week = await calendar(`q=${token}&from=2041-03-25&to=2041-03-31`);
      expect([week.from, week.to]).toEqual(['2041-03-25', '2041-03-31']);
      expect(week.items.map((item) => item.id).sort()).toEqual(Object.keys(spring).sort());
      for (const item of week.items) expect([item.dueOn, item.dueTime]).toEqual(spring[item.id]);
      // The month of October as six whole weeks.
      const month = await calendar(`q=${token}&from=2041-09-30&to=2041-11-10`);
      expect(month.items.map((item) => item.id).sort()).toEqual(Object.keys(autumn).sort());
      for (const item of month.items) expect([item.dueOn, item.dueTime]).toEqual(autumn[item.id]);
    });

    it('names the zone and its today; a read without a range answers the server\'s own week or month', async () => {
      const before = new Date();
      const week = await calendar(`q=${token}&view=week`);
      const after = new Date();
      expect(week.timeZone).toBe('Europe/Warsaw');
      expect([dayIn('Europe/Warsaw', before), dayIn('Europe/Warsaw', after)]).toContain(week.today);
      expect(weekday(week.from)).toBe(1);
      expect(week.to).toBe(plusDays(week.from, 6));
      expect(week.from <= week.today && week.today <= week.to).toBe(true);

      const month = await calendar(`q=${token}&view=month`);
      const first = `${month.today.slice(0, 8)}01`;
      expect(weekday(month.from)).toBe(1);
      expect(month.to).toBe(plusDays(month.from, 41));
      expect(month.from <= first && first <= plusDays(month.from, 6)).toBe(true);
      // Nothing named: the week.
      const unnamed = await calendar(`q=${token}`);
      expect([unnamed.from, unnamed.to]).toEqual([week.from, week.to]);
    });

    it('answers another zone\'s name and today once the setting changes', async () => {
      // 25 hours apart: their todays differ at every moment.
      try {
        for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
          await setZone(zone);
          const before = new Date();
          const answer = await calendar(`q=${token}`);
          const after = new Date();
          expect(answer.timeZone).toBe(zone);
          expect([dayIn(zone, before), dayIn(zone, after)]).toContain(answer.today);
        }
      } finally {
        await setZone('Europe/Warsaw');
      }
    });
  });

  describe('who sees what, the counts and the limits (FR-038, FR-039, FR-042, FR-048)', () => {
    const vis = fresh('cav');
    const seen = {} as Record<'open' | 'closed' | 'draft' | 'private' | 'undated' | 'closedUndated' | 'overdueJan' | 'overdueMar' | 'closedOverdue', string>;
    const hidden = {} as Record<'draft' | 'private' | 'privateUndated' | 'privateOverdue', string>;
    const WEEK = 'from=2041-06-10&to=2041-06-16';

    beforeAll(async () => {
      tokens.push(vis);
      const mine = (title: string, body: Record<string, unknown>) => create(reader.cookies, { title: `${vis} ${title}`, ...body });
      const theirs = (title: string, body: Record<string, unknown>) => create(other.cookies, { title: `${vis} ${title}`, ...body });
      seen.open = await mine('open', { dueOn: '2041-06-11' });
      seen.closed = await mine('closed', { dueOn: '2041-06-11' });
      seen.draft = await mine('draft', { dueOn: '2041-06-12', draft: true });
      seen.private = await mine('private', { dueOn: '2041-06-12', private: true });
      seen.undated = await mine('undated', {});
      seen.closedUndated = await mine('closed undated', {});
      seen.overdueJan = await mine('overdue jan', { dueOn: '2020-01-10' });
      seen.overdueMar = await mine('overdue mar', { dueOn: '2020-03-01' });
      seen.closedOverdue = await mine('closed overdue', { dueOn: '2020-01-15' });
      hidden.draft = await theirs('draft', { dueOn: '2041-06-12', draft: true });
      hidden.private = await theirs('private', { dueOn: '2041-06-12', private: true });
      hidden.privateUndated = await theirs('private undated', { private: true });
      hidden.privateOverdue = await theirs('private overdue', { dueOn: '2020-01-20', private: true });
      await h.em().getConnection().execute(`update "tasks" set "status" = 'done' where "id" = any(?::uuid[])`, [
        `{${[seen.closed, seen.closedUndated, seen.closedOverdue].join(',')}}`,
      ]);
    });

    it('answers open Tasks unless the status filter asks for closed ones', async () => {
      const open = (await calendar(`q=${vis}&${WEEK}`)).items.map((item) => item.id);
      expect(open).toContain(seen.open);
      expect(open).not.toContain(seen.closed);
      expect((await calendar(`q=${vis}&${WEEK}&statusCategory=done`)).items.map((item) => item.id)).toEqual([seen.closed]);
      expect((await calendar(`q=${vis}&${WEEK}&status=done`)).items.map((item) => item.id)).toEqual([seen.closed]);
    });

    it('marks the reader\'s own draft and private Task; another\'s are neither items nor counted, and they see them', async () => {
      const read = await calendar(`q=${vis}&${WEEK}`);
      const byId = new Map(read.items.map((item) => [item.id, item]));
      expect(byId.get(seen.draft)).toMatchObject({ draft: true, private: false });
      expect(byId.get(seen.private)).toMatchObject({ draft: false, private: true });
      expect(byId.has(hidden.draft)).toBe(false);
      expect(byId.has(hidden.private)).toBe(false);
      expect(read.counts).toEqual({ undated: 1, overdueBefore: 2 });
      // The control: their creator sees both, and counts their own.
      const control = await calendar(`q=${vis}&${WEEK}`, other.cookies);
      expect(control.items.map((item) => item.id)).toEqual(expect.arrayContaining([hidden.draft, hidden.private]));
      expect(control.counts).toEqual({ undated: 2, overdueBefore: 3 });
    });

    it('hides a Task of a Project the reader may not see, which a reader of the Project sees', async () => {
      const [reached, elsewhere] = [await seedCrmOrganization(h.em(), 'cal reached'), await seedCrmOrganization(h.em(), 'cal other')];
      const rep = await seedCrmSalesRep(h.em(), [reached], ['tasks:read', 'projects:read']);
      const response = await h.app.inject({
        method: 'POST',
        url: '/api/v1/admin/projects',
        cookies: admin,
        payload: {
          title: `${vis} project`,
          organizationIds: [elsewhere],
          visibility: 'everyone',
          stages: [{ name: 'Only', color: '#3b82f6', plannedDurationDays: 1 }],
        },
      });
      expect(response.statusCode, response.body).toBe(201);
      const project = (response.json() as { data: { id: string; stages: Array<{ id: string }> } }).data;
      try {
        const inProject = await create(admin, {
          title: `${vis} in project`,
          dueOn: '2041-06-13',
          context: { contextType: 'project', contextId: project.id, contextGroupId: project.stages[0]!.id },
        });
        const undatedInProject = await create(admin, {
          title: `${vis} undated in project`,
          context: { contextType: 'project', contextId: project.id, contextGroupId: project.stages[0]!.id },
        });
        const repRead = await calendar(`q=${vis}&${WEEK}`, rep.cookies);
        expect(repRead.items.map((item) => item.id)).not.toContain(inProject);
        const control = await calendar(`q=${vis}&${WEEK}`, admin);
        expect(control.items.map((item) => item.id)).toContain(inProject);
        // Counted for the one who sees it, and not for the one who does not.
        expect(await listed(`q=${vis}&statusCategory=open&noDueDate=true`, admin)).toContain(undatedInProject);
        expect(control.counts.undated).toBe((await listed(`q=${vis}&statusCategory=open&noDueDate=true`, admin)).length);
        expect(repRead.counts.undated).toBe((await listed(`q=${vis}&statusCategory=open&noDueDate=true`, rep.cookies)).length);
        expect(repRead.counts.undated).toBeLessThan(control.counts.undated);
      } finally {
        rep.undo();
        await h.em().getConnection().execute(`delete from "projects" where "id" = ?`, [project.id]);
      }
    });

    it('each count equals the length of the list its query opens — a closed undated Task present, and under the reader\'s own dueTo', async () => {
      const plain = await calendar(`q=${vis}&${WEEK}`);
      const undated = await listed(`q=${vis}&statusCategory=open&noDueDate=true`);
      const overdue = await listed(`q=${vis}&statusCategory=open&overdue=true&dueTo=2041-06-09`);
      expect(undated).not.toContain(seen.closedUndated);
      expect(plain.counts).toEqual({ undated: undated.length, overdueBefore: overdue.length });
      expect(overdue.sort()).toEqual([seen.overdueJan, seen.overdueMar].sort());

      // An earlier dueTo of the reader's own is the bound of the overdue count.
      const bounded = await calendar(`q=${vis}&${WEEK}&dueTo=2020-02-01`);
      const boundedOverdue = await listed(`q=${vis}&statusCategory=open&overdue=true&dueTo=2020-02-01`);
      expect(bounded.counts.overdueBefore).toBe(boundedOverdue.length);
      expect(boundedOverdue).toEqual([seen.overdueJan]);
      expect(bounded.items).toEqual([]);
    });

    it('answers 500 Tasks and says there are more when 501 fall in the range; 500 are not cut', async () => {
      const many = fresh('cam');
      tokens.push(many);
      await bulk(many, 501, '2041-08-14', reader.adminUserId);
      const cut = await calendar(`q=${many}&from=2041-08-11&to=2041-08-17`);
      expect(cut.items).toHaveLength(500);
      expect(cut.truncated).toBe(true);
      await h.em().getConnection().execute(`delete from "tasks" where "number" = ?`, [`TSK-C${many}-0501`]);
      const whole = await calendar(`q=${many}&from=2041-08-11&to=2041-08-17`);
      expect(whole.items).toHaveLength(500);
      expect(whole.truncated).toBe(false);
    });

    it('runs as many statements for 50 Tasks as for 5', async () => {
      const five = fresh('caf');
      const fifty = fresh('cag');
      tokens.push(five, fifty);
      for (const [tag, count] of [[five, 5], [fifty, 50]] as const) {
        await bulk(tag, count, '2041-09-04', reader.adminUserId);
        // Assignees and a parent on every Task, so their facts are read too.
        await h.em().getConnection().execute(
          `insert into "task_assignees" ("task_id", "admin_user_id")
           select t."id", ? from "tasks" t where t."title" like ?`,
          [other.adminUserId, `%${tag}%`],
        );
      }
      const statements = async (tag: string): Promise<number> => {
        let n = 0;
        const untap = tapStatements(h.em(), () => {
          n += 1;
        });
        try {
          await calendar(`q=${tag}&from=2041-09-01&to=2041-09-07`);
        } finally {
          untap();
        }
        return n;
      };
      await statements(five);
      const [small, large] = [await statements(five), await statements(fifty)];
      expect(large, `5 Tasks: ${small} statements; 50 Tasks: ${large}`).toBe(small);
    });
  });
});
