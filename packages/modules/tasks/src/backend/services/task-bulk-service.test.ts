import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES, type AdminUserRecord } from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';
import { ModuleDisabledError } from '@endora-commerce/platform/kernel';
import { withSystemScopeActingFor } from '@endora-commerce/platform/tenancy';
import { TaskBulkService } from './task-bulk-service.js';
import type { TaskReassignment } from './task-reassign-command.js';

/**
 * `specs/228-bulk-owner-reassignment/` T063 — the branches of the selection action on Tasks that
 * the database cannot be made to take on demand: a Command failing in a way other than `404`, a
 * module switched off in the middle of the action, and the bell or the people failing once Tasks
 * have committed. What a move writes is the integration test's (`reassign.test.ts`).
 */
const ACTOR = '00000000-0000-4000-8000-0000000228a0';
const A = '00000000-0000-4000-8000-0000000228a1';
const B = '00000000-0000-4000-8000-0000000228b1';
const T = (n: number) => `00000000-0000-4000-8000-0000002280${String(n).padStart(2, '0')}`;

const person = (id: string, name: string): AdminUserRecord =>
  ({ id, firstName: name, lastName: '', status: 'active', deletedAt: null, email: `${name}@x.local` }) as unknown as AdminUserRecord;

function build(answers: Record<string, TaskReassignment | Error>) {
  const ran: string[] = [];
  const log = { warn: vi.fn() };
  const bell = { record: vi.fn(async (_entry: { targetAdminUserId: string }) => ({}) as never) };
  const findByIds = vi.fn(async () => [person(A, 'Ann'), person(B, 'Bob')]);
  const service = new TaskBulkService({
    emFactory: () => ({}) as never,
    commandBus: {
      run: (async (command: { objectId?: string }) => {
        const id = command.objectId!;
        ran.push(id);
        const answer = answers[id];
        if (answer instanceof Error) throw answer;
        return answer;
      }) as never,
    },
    access: {
      findVisible: async (id: string) =>
        ({ id, is_private: false, is_draft: false, created_by_admin_user_id: ACTOR }) as never,
      visibleIds: async () => new Set<string>(),
    },
    contexts: { presentFor: () => null },
    adminUsers: {
      findByIds: findByIds as never,
      findById: async () => null,
    } as never,
    permissions: { listPermissions: async () => ['*'] } as never,
    bell: bell as never,
    isPresent: () => true,
    translate: async () => 'Unnamed',
    log,
  });
  // `assertMayBeAssigned` reads the recipient as active through `findByIds(…, { activeOnly })`.
  const replace = (ids: string[]) =>
    withSystemScopeActingFor(ACTOR, 'test: tasks bulk service', () =>
      service.replace({ toAdminUserId: B, replaceAdminUserIds: [A], ids }),
    );
  return { replace, ran, log, bell, findByIds };
}

const moved: TaskReassignment = { outcome: 'moved', replacedAdminUserIds: [A], draft: false };

describe('TaskBulkService.replace — one Task failing stops nothing (FR-019)', () => {
  it('reports a failure other than 404 as could_not_change, logs it with the error, and moves the next Task', async () => {
    const boom = new Error('connection reset');
    const { replace, ran, log } = build({ [T(1)]: moved, [T(2)]: boom, [T(3)]: moved });

    const result = await replace([T(1), T(2), T(3)]);

    expect(result.records).toEqual([
      { id: T(1), outcome: 'moved' },
      { id: T(2), outcome: 'skipped', reason: 'could_not_change' },
      { id: T(3), outcome: 'moved' },
    ]);
    expect(ran).toEqual([T(1), T(2), T(3)]);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err: boom, taskId: T(2) }), expect.any(String));
  });

  it('answers a Task deleted between the read and the lock as not_available, unlogged', async () => {
    const { replace, log } = build({ [T(1)]: new HttpError(404, ERROR_CODES.TASK_NOT_FOUND, 'Task not found.') });

    const result = await replace([T(1)]);

    expect(result.records).toEqual([{ id: T(1), outcome: 'skipped', reason: 'not_available' }]);
    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe('TaskBulkService.replace — a module switched off on the way', () => {
  it('ends the request as a single change would while nothing has moved', async () => {
    const { replace, bell } = build({ [T(1)]: new ModuleDisabledError('tasks'), [T(2)]: moved });

    await expect(replace([T(1), T(2)])).rejects.toBeInstanceOf(ModuleDisabledError);
    expect(bell.record).not.toHaveBeenCalled();
  });

  it('once a Task has moved, answers the rest as could_not_change, tries none of them, and still tells the people', async () => {
    const off = new ModuleDisabledError('tasks');
    const { replace, ran, bell, log } = build({ [T(1)]: moved, [T(2)]: off, [T(3)]: moved });

    const result = await replace([T(1), T(2), T(3)]);

    expect(result.records).toEqual([
      { id: T(1), outcome: 'moved' },
      { id: T(2), outcome: 'skipped', reason: 'could_not_change' },
      { id: T(3), outcome: 'skipped', reason: 'could_not_change' },
    ]);
    expect(ran).toEqual([T(1), T(2)]);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err: off, notTried: 2 }), expect.any(String));
    expect(bell.record.mock.calls.map(([entry]) => entry.targetAdminUserId)).toEqual([B, A]);
  });
});

describe('TaskBulkService.replace — the bell never fails the request (FR-030)', () => {
  it('logs a bell entry that could not be written, with the error, and writes the next one', async () => {
    const { replace, bell, log } = build({ [T(1)]: moved });
    const refused = new Error('bell refused');
    bell.record.mockRejectedValueOnce(refused);

    const result = await replace([T(1)]);

    expect(result.counts.moved).toBe(1);
    expect(bell.record).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err: refused }), expect.any(String));
  });

  it('logs a failed name lookup, with the error, and still answers what moved', async () => {
    const { replace, bell, log, findByIds } = build({ [T(1)]: moved });
    const lookup = new Error('admin_users unavailable');
    // The first read is the recipient's check; the second, the people of the bell.
    findByIds.mockImplementationOnce(async () => [person(B, 'Bob')]).mockRejectedValueOnce(lookup);

    const result = await replace([T(1)]);

    expect(result.records).toEqual([{ id: T(1), outcome: 'moved' }]);
    expect(bell.record).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err: lookup }), expect.any(String));
  });
});

describe('TaskBulkService.replace — the actor', () => {
  it('refuses a request with no administrator behind it before anything is read', async () => {
    const { ran } = build({ [T(1)]: moved });
    const service = new TaskBulkService({} as never);

    await expect(service.replace({ toAdminUserId: B, replaceAdminUserIds: [A], ids: [T(1)] })).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(ran).toEqual([]);
  });
});
