import { describe, expect, it, vi } from 'vitest';
import { ERROR_CODES, type AdminUserRecord } from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';
import { ModuleDisabledError } from '@endora-commerce/platform/kernel';
import type { ReplaceSalesRepsOutcome } from '../commands/sales-rep-assignment.commands.js';
import { SalesRepBulkService, type SalesRepBulkServiceDeps } from './sales-rep-bulk-service.js';

/**
 * `specs/228-bulk-owner-reassignment/` (FR-019, FR-030) — the branches of the selection action on
 * organisations that no database is needed for: a failure of one record stops none of the others;
 * once one has moved, nothing fails the request, a switched-off module included; every failure is
 * logged with its error.
 */
const ACTOR = '00000000-0000-4000-8000-0000000000a0';
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const ORG = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'];

const person = (id: string, lastName: string): AdminUserRecord =>
  ({ id, firstName: 'P', lastName, status: 'active', deletedAt: null }) as AdminUserRecord;

type Step = ReplaceSalesRepsOutcome | Error;

function harness(steps: Step[], overrides: Partial<SalesRepBulkServiceDeps> = {}) {
  const queue = [...steps];
  const run = vi.fn(async () => {
    const next = queue.shift();
    if (next === undefined) throw new Error('no more steps');
    if (next instanceof Error) throw next;
    return next;
  });
  const record = vi.fn(async () => undefined);
  const warn = vi.fn();
  const deps: SalesRepBulkServiceDeps = {
    emFactory: () => {
      throw new Error('not read here');
    },
    commandBus: { run: run as never },
    adminUsers: {
      findById: vi.fn(async (id: string) => (id === B ? person(B, 'B') : null)),
      findByIds: vi.fn(async (ids: readonly string[]) => [person(A, 'A'), person(B, 'B')].filter((p) => ids.includes(p.id))),
    },
    bell: () => ({ record }) as never,
    isPresent: () => true,
    log: { warn },
    ...overrides,
  };
  return { service: new SalesRepBulkService(deps), run, record, warn };
}

const moved: ReplaceSalesRepsOutcome = { outcome: 'moved', replacedAdminUserIds: [A] };
const body = { toAdminUserId: B, replaceAdminUserIds: [A], ids: ORG };

describe('SalesRepBulkService.replace', () => {
  it('reports a failure other than 404 as could_not_change, logs it with its error, and goes on', async () => {
    const boom = new Error('deadlock detected');
    const { service, warn } = harness([moved, boom, moved]);

    const result = await service.replace(ACTOR, body);

    expect(result.records).toEqual([
      { id: ORG[0], outcome: 'moved' },
      { id: ORG[1], outcome: 'skipped', reason: 'could_not_change' },
      { id: ORG[2], outcome: 'moved' },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ err: boom, organizationId: ORG[1] }), expect.any(String));
  });

  it.each([
    [new HttpError(404, ERROR_CODES.NOT_FOUND, 'x'), 'not_available'],
    [new HttpError(422, ERROR_CODES.ORGANIZATION_PERSONAL, 'x'), 'personal_organization'],
    [new HttpError(409, ERROR_CODES.RECORD_MERGE_IN_PROGRESS, 'x'), 'temporarily_locked'],
    [new HttpError(409, ERROR_CODES.ORGANIZATION_MERGED, 'x'), 'not_available'],
  ] as const)('answers %s as %s', async (error, reason) => {
    const { service, warn } = harness([error, moved, moved]);
    const result = await service.replace(ACTOR, body);
    expect(result.records[0]).toEqual({ id: ORG[0], outcome: 'skipped', reason });
    expect(result.counts).toEqual({ moved: 2, unchanged: 0, skipped: 1 });
    expect(warn).not.toHaveBeenCalled();
  });

  it('ends the rest as could_not_change when a module is switched off after a move, and still tells people', async () => {
    const off = new ModuleDisabledError('organizations');
    const { service, record, warn } = harness([moved, off]);

    const result = await service.replace(ACTOR, body);

    expect(result.records).toEqual([
      { id: ORG[0], outcome: 'moved' },
      { id: ORG[1], outcome: 'skipped', reason: 'could_not_change' },
      { id: ORG[2], outcome: 'skipped', reason: 'could_not_change' },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ err: off }), expect.any(String));
    expect(record).toHaveBeenCalledTimes(2);
  });

  it('rethrows a switched-off module when nothing has moved yet', async () => {
    const off = new ModuleDisabledError('organizations');
    const { service, record } = harness([off]);
    await expect(service.replace(ACTOR, body)).rejects.toBe(off);
    expect(record).not.toHaveBeenCalled();
  });

  it('answers when a bell entry fails, logging the error, and still writes the other entry', async () => {
    const boom = new Error('bell down');
    const { service, record, warn } = harness([moved, moved, moved]);
    record.mockRejectedValueOnce(boom);

    const result = await service.replace(ACTOR, body);

    expect(result.counts.moved).toBe(3);
    expect(record).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ err: boom }), expect.any(String));
  });

  it('answers when reading the people for the bell fails, logging the error', async () => {
    const boom = new Error('admin_users unreachable');
    const findByIds = vi.fn(async () => {
      throw boom;
    });
    const { service, record, warn } = harness([moved, moved, moved], {
      adminUsers: { findById: vi.fn(async () => person(B, 'B')), findByIds },
    });

    const result = await service.replace(ACTOR, body);

    expect(result.counts.moved).toBe(3);
    expect(record).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ err: boom }), expect.any(String));
  });

  it('refuses an inactive recipient before any Command runs', async () => {
    const { service, run } = harness([moved], {
      adminUsers: {
        findById: vi.fn(async () => ({ ...person(B, 'B'), status: 'inactive' }) as AdminUserRecord),
        findByIds: vi.fn(async () => []),
      },
    });
    await expect(service.replace(ACTOR, body)).rejects.toMatchObject({ statusCode: 422, code: ERROR_CODES.ORGANIZATION_SALES_REP_NOT_ELIGIBLE });
    expect(run).not.toHaveBeenCalled();
  });
});
