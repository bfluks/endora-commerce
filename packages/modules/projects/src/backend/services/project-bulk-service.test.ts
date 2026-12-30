import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AdminUserRecord } from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';
import { ModuleDisabledError } from '@endora-commerce/platform/kernel';

/**
 * `specs/228-bulk-owner-reassignment/` — the branches of the projects selection action that the
 * integration suite cannot reach cheaply: a module switched off part-way, the people or the bell
 * failing after projects committed, and what reaches `replaceMembers`.
 */

const scope = vi.hoisted(() => ({ actor: { kind: 'admin', id: '00000000-0000-4000-8000-0000000000f1' } as { kind: string; id?: string } }));

vi.mock('@endora-commerce/platform/tenancy', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/platform/tenancy')>('@endora-commerce/platform/tenancy');
  return { ...actual, getTenantContext: () => ({ mode: 'all', actor: scope.actor }) };
});

const { ProjectBulkService } = await import('./project-bulk-service.js');

const ACTOR = '00000000-0000-4000-8000-0000000000f1';
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const [P1, P2, P3] = ['00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000103'];

const person = (id: string, lastName: string): AdminUserRecord =>
  ({ id, firstName: 'Ann', lastName, status: 'active', deletedAt: null }) as unknown as AdminUserRecord;

function harness(replaceMembers: (id: string) => Promise<unknown>) {
  const log = { warn: vi.fn() };
  const record = vi.fn(async (_entry: { targetAdminUserId: string }) => undefined);
  const deps = {
    emFactory: () => ({ execute: vi.fn() }) as never,
    projects: { replaceMembers: vi.fn(async (id: string) => replaceMembers(id)) },
    access: { visibleIds: vi.fn(async () => new Set<string>()) },
    adminUsers: {
      findById: vi.fn(async () => person(B, 'B')),
      findByIds: vi.fn(async () => [person(B, 'B'), person(A, 'A')]),
    },
    bell: () => ({ record }),
    isPresent: () => true,
    log,
  };
  return { service: new ProjectBulkService(deps as never), deps, log, record };
}

const body = { toAdminUserId: B, replaceAdminUserIds: [A], ids: [P1, P2, P3] };
const moved = { outcome: 'moved', replacedAdminUserIds: [A] };

describe('ProjectBulkService', () => {
  beforeEach(() => {
    scope.actor = { kind: 'admin', id: ACTOR };
  });

  it('hands every option to replaceMembers, with the operation id it answers with', async () => {
    const { service, deps } = harness(async () => moved);

    const result = await service.replace(body);

    expect(deps.projects.replaceMembers.mock.calls).toEqual(
      [P1, P2, P3].map((id) => [id, { replaceAdminUserIds: [A], toAdminUserId: B, operationId: result.operationId }]),
    );
  });

  it('ends the rest as could_not_change when a module is switched off after a move, and still tells people', async () => {
    const off = new ModuleDisabledError('projects');
    const { service, log, record } = harness(async (id) => {
      if (id === P1) return moved;
      throw off;
    });

    const result = await service.replace(body);

    expect(result.records).toEqual([
      { id: P1, outcome: 'moved' },
      { id: P2, outcome: 'skipped', reason: 'could_not_change' },
      { id: P3, outcome: 'skipped', reason: 'could_not_change' },
    ]);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err: off, projectId: P2, notTried: 2 }), expect.any(String));
    expect(record.mock.calls.map(([entry]) => entry.targetAdminUserId)).toEqual([B, A]);
  });

  it('fails the request as a single change would when the module is off before anything moved', async () => {
    const off = new ModuleDisabledError('projects');
    const { service, record } = harness(async () => {
      throw off;
    });

    await expect(service.replace(body)).rejects.toBe(off);
    expect(record).not.toHaveBeenCalled();
  });

  it('reads a refusal by its code: not found and merged are not_available, a merge under way is temporarily_locked', async () => {
    const refusals: Record<string, Error> = {
      [P1]: new HttpError(404, 'PROJECT_NOT_FOUND', 'x'),
      [P2]: new HttpError(409, 'PROJECT_MERGED', 'x'),
      [P3]: new HttpError(409, 'RECORD_MERGE_IN_PROGRESS', 'x'),
    };
    const { service, log } = harness(async (id) => {
      throw refusals[id];
    });

    const result = await service.replace(body);

    expect(result.records.map((record) => record.reason)).toEqual(['not_available', 'not_available', 'temporarily_locked']);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('logs a failed reading of the people with its error and still answers', async () => {
    const { service, deps, log, record } = harness(async () => moved);
    const failure = new Error('admin_users went away');
    deps.adminUsers.findByIds.mockRejectedValueOnce(failure);

    const result = await service.replace(body);

    expect(result.counts.moved).toBe(3);
    expect(record).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err: failure }), expect.any(String));
  });

  it('logs a bell entry that failed with its error and still writes the next one', async () => {
    const { service, log, record } = harness(async () => moved);
    const failure = new Error('the bell is full');
    record.mockRejectedValueOnce(failure);

    await service.replace(body);

    expect(record).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err: failure }), expect.any(String));
  });

  it('refuses a request with no administrator behind it instead of acting as the system', async () => {
    scope.actor = { kind: 'system' };
    const { service, deps } = harness(async () => moved);

    await expect(service.replace(body)).rejects.toThrow();
    await expect(service.holders([P1])).rejects.toThrow();
    expect(deps.projects.replaceMembers).not.toHaveBeenCalled();
  });
});
