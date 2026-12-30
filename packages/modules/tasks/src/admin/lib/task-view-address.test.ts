import { describe, expect, it } from 'vitest';
import { readReturnTo } from '@endora-commerce/admin-kit/lib';
import { calendarCountHref, calendarTaskHref, readTaskView, withTaskView } from './task-view-address.js';
import { filtersOnly } from './task-filters.js';

/**
 * The address of *Tasks* and *My tasks* once a calendar is the third view
 * (`specs/226-department-tasks/` research R10, `contracts/admin-api.md` §4,
 * T210). Far-off dates: nothing here may depend on the day of the run.
 */

function query(href: string): URLSearchParams {
  return new URLSearchParams(href.split('?')[1] ?? '');
}

describe('readTaskView', () => {
  it('lets the view in the address win over the remembered one', () => {
    expect(readTaskView(new URLSearchParams('view=month&date=2031-05-14'), 'list')).toEqual({
      mode: 'calendar',
      calendarView: 'month',
      date: '2031-05-14',
      fromAddress: true,
    });
    expect(readTaskView(new URLSearchParams('view=list'), 'calendar')).toMatchObject({ mode: 'list', fromAddress: true });
  });

  it('applies the remembered view when the address names none, a remembered calendar as a week', () => {
    expect(readTaskView(new URLSearchParams('q=rack'), 'board')).toMatchObject({ mode: 'board', fromAddress: false });
    expect(readTaskView(new URLSearchParams(''), 'calendar')).toEqual({
      mode: 'calendar',
      calendarView: 'week',
      date: null,
      fromAddress: false,
    });
  });

  it('reads a broken date, or a view it does not know, as none', () => {
    expect(readTaskView(new URLSearchParams('view=week&date=2031-02-30'), 'list').date).toBeNull();
    expect(readTaskView(new URLSearchParams('view=week&date=tomorrow'), 'list').date).toBeNull();
    expect(readTaskView(new URLSearchParams('view=agenda'), 'board')).toMatchObject({ mode: 'board', fromAddress: false });
  });

  it('writes a view and its day into the address, keeping the filters', () => {
    const next = withTaskView(new URLSearchParams('q=rack&view=list'), 'calendar', 'month', '2031-05-14');
    expect(readTaskView(next, 'list')).toMatchObject({ mode: 'calendar', calendarView: 'month', date: '2031-05-14' });
    expect(next.get('q')).toBe('rack');
    expect(withTaskView(next, 'board').has('date')).toBe(false);
  });
});

describe('calendarCountHref', () => {
  it('opens the list with the reader’s filters, open tasks only and no due date', () => {
    const here = { pathname: '/tasks', params: new URLSearchParams('view=week&date=2031-05-14&q=rack&statusCategory=done&status=todo') };
    const href = calendarCountHref(here, 'undated', '2031-05-12', { mine: false });
    expect(href.split('?')[0]).toBe('/tasks');
    const opened = query(href);
    expect(readTaskView(opened, 'calendar').mode).toBe('list');
    expect(opened.getAll('statusCategory')).toEqual(['open']);
    expect(opened.getAll('status')).toEqual(['todo']);
    expect(opened.get('noDueDate')).toBe('true');
    expect(opened.get('q')).toBe('rack');
    expect(opened.has('date')).toBe(false);
  });

  it('opens the overdue tasks due up to the day before the range', () => {
    const here = { pathname: '/tasks', params: new URLSearchParams('view=month&assignee=me') };
    const opened = query(calendarCountHref(here, 'overdueBefore', '2031-03-01', { mine: false }));
    expect(opened.getAll('statusCategory')).toEqual(['open']);
    expect(opened.get('overdue')).toBe('true');
    expect(opened.get('dueTo')).toBe('2031-02-28');
    expect(opened.getAll('assignee')).toEqual(['me']);
  });

  it('keeps the reader’s own dueTo when it is earlier, and replaces a later one', () => {
    const earlier = { pathname: '/tasks', params: new URLSearchParams('dueTo=2031-01-10') };
    expect(query(calendarCountHref(earlier, 'overdueBefore', '2031-03-01', { mine: false })).get('dueTo')).toBe('2031-01-10');
    const later = { pathname: '/tasks', params: new URLSearchParams('dueTo=2031-04-10') };
    expect(query(calendarCountHref(later, 'overdueBefore', '2031-03-01', { mine: false })).get('dueTo')).toBe('2031-02-28');
  });

  it('sends no status category on My tasks, which implies it', () => {
    const here = { pathname: '/tasks/mine', params: new URLSearchParams('view=week&priority=high') };
    const opened = query(calendarCountHref(here, 'undated', '2031-05-12', { mine: true }));
    expect(opened.has('statusCategory')).toBe(false);
    expect(opened.get('noDueDate')).toBe('true');
    expect(opened.get('priority')).toBe('high');
  });
});

describe('calendarTaskHref', () => {
  it('leads back to the same view, day and filters', () => {
    const here = { pathname: '/tasks/mine', params: new URLSearchParams('priority=high&cf.region.contains=north') };
    const href = calendarTaskHref('00000000-0000-4000-8000-0000000007a1', here, 'month', '2031-05-14');
    expect(href.split('?')[0]).toBe('/tasks/00000000-0000-4000-8000-0000000007a1');
    const back = readReturnTo(query(href));
    expect(back?.split('?')[0]).toBe('/tasks/mine');
    const backQuery = query(back ?? '');
    expect(readTaskView(backQuery, 'list')).toMatchObject({ mode: 'calendar', calendarView: 'month', date: '2031-05-14' });
    expect(filtersOnly(backQuery).toString()).toBe(filtersOnly(here.params).toString());
  });

  it('leads back to the server’s own week when no day was asked for', () => {
    const here = { pathname: '/tasks', params: new URLSearchParams('') };
    const back = query(readReturnTo(query(calendarTaskHref('x', here, 'week', null))) ?? '');
    expect(readTaskView(back, 'list')).toMatchObject({ mode: 'calendar', calendarView: 'week', date: null });
  });
});
