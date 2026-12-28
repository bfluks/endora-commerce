import { describe, expect, it } from 'vitest';
import { withoutFigures } from './project-value-service.js';

/**
 * `specs/223-project-value-and-parties/` research R-4 — a store the database refused is logged by
 * what the error says about itself, never with the figure it failed to store. The driver copies
 * every field of PostgreSQL's error onto the error it throws, and several of them quote values.
 */
describe('withoutFigures', () => {
  function databaseError(message: string, fields: Record<string, string>): Error {
    const error = new Error(message) as Error & Record<string, string>;
    error.name = 'DriverException';
    Object.assign(error, fields);
    return error;
  }

  it.each([
    {
      case: 'a check constraint, whose detail names the row',
      error: databaseError('new row for relation "projects" violates check constraint "projects_computed_amount_check"', {
        code: '23514',
        constraint: 'projects_computed_amount_check',
        detail: 'Failing row contains (987654.32, PLN).',
      }),
      kept: { code: '23514', constraint: 'projects_computed_amount_check' },
    },
    {
      case: 'a malformed number, which the message quotes',
      error: databaseError('invalid input syntax for type numeric: "987654.32"', { code: '22P02', routine: 'set_var_from_str' }),
      kept: { code: '22P02', routine: 'set_var_from_str' },
    },
    {
      case: 'an error raised in a function, whose context quotes the statement',
      error: databaseError('numeric field overflow', { code: '22003', where: 'SQL statement "select 987654.32::numeric(4,2)"', hint: '987654.32' }),
      kept: { code: '22003', message: 'numeric field overflow' },
    },
  ])('keeps the code and drops every figure: $case', ({ error, kept }) => {
    const logged = withoutFigures(error) as Error & Record<string, unknown>;
    expect(logged).toBeInstanceOf(Error);
    expect(logged.name).toBe('DriverException');
    expect(logged).toMatchObject(kept);
    expect(JSON.stringify({ ...logged, message: logged.message, stack: logged.stack })).not.toContain('987654');
  });

  it('keeps the stack frames of the original error', () => {
    const error = databaseError('numeric field overflow', { code: '22003' });
    const frames = (error.stack ?? '').split('\n').filter((line) => line.trim().startsWith('at '));
    expect(frames.length).toBeGreaterThan(0);
    expect(withoutFigures(error).stack).toContain(frames[0]);
  });
});
