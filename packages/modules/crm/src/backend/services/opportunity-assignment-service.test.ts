/**
 * `specs/228-bulk-owner-reassignment/` T030 (research R-10) — `OpportunityAssignmentService.reassign`,
 * the bulk action's write of one Opportunity, beside the single route's `assign`.
 *
 * The branches are decided on the Opportunity as the lock reads it; the Command runs on a stand-in
 * bus that hands it a stand-in EntityManager, so what is asserted is the answer, whether anything
 * was written (the after-state, the version) and whether anybody was told.
 */
import { describe, expect, it } from 'vitest';
import type { AdminUserRecord } from '@endora-commerce/contracts';
import type { CrmNotification } from './crm-notifier.js';
import { quoteLedManaged } from './quote-led-guard.js';
import { OpportunityAssignmentService, type OpportunityAssignmentServiceDeps } from './opportunity-assignment-service.js';

const ORG = '00000000-0000-4000-8000-000000228b01';
const OPP = '00000000-0000-4000-8000-000000228b02';
const A = '00000000-0000-4000-8000-000000228b0a';
const B = '00000000-0000-4000-8000-000000228b0b';
const C = '00000000-0000-4000-8000-000000228b0c';
const OPERATION = '00000000-0000-4000-8000-000000228b99';

interface Written {
  action: string;
  after?: Record<string, unknown> | null;
  skipAudit?: boolean;
  event?: unknown;
}

function setup(options: { holder?: string | null; reach?: boolean; paired?: boolean } = {}) {
  const opportunity = { id: OPP, organizationId: ORG, number: 'SZ/2026/0228', title: 'T', assignedAdminUserId: options.holder === undefined ? A : options.holder, version: 3 };
  const written: Written[] = [];
  const sent: CrmNotification[] = [];
  const journal: unknown[] = [];
  const em = {
    findOne: async () => opportunity,
    flush: async () => undefined,
  };
  const deps = {
    emFactory: () => em,
    commandBus: {
      run: async (command: { action: string; run: (ctx: { em: unknown }) => Promise<{ result: unknown; after?: Record<string, unknown>; skipAudit?: boolean }>; event?: (result: unknown) => unknown }) => {
        const out = await command.run({ em });
        written.push({ action: command.action, after: out.after ?? null, ...(out.skipAudit ? { skipAudit: true } : {}), event: command.event?.(out.result) });
        return out.result;
      },
    },
    adminUsers: {
      findById: async (id: string) => ({ id, status: 'active', deletedAt: null }) as unknown as AdminUserRecord,
    },
    notifier: {
      notify: async (notification: CrmNotification) => {
        sent.push(notification);
        return 'recorded' as const;
      },
    },
    canReach: async () => options.reach ?? true,
    quoteLed: {
      refuseForQuote: async () => {
        if (options.paired) throw quoteLedManaged('owner', OPP);
      },
    },
  } as unknown as OpportunityAssignmentServiceDeps;
  const service = new OpportunityAssignmentService(deps);
  const reassign = (expectedAdminUserId: string | null, toAdminUserId = B) =>
    service.reassign(OPP, {
      toAdminUserId,
      expectedAdminUserId,
      operationId: OPERATION,
      journal: async (_em, entry) => {
        journal.push(entry);
      },
    });
  return { service, opportunity, written, sent, journal, reassign };
}

describe('OpportunityAssignmentService.reassign (228 T030)', () => {
  it('moves an Opportunity still held by the expected person: one audited write with the operation id and the event', async () => {
    const { opportunity, written, journal, reassign } = setup();
    expect(await reassign(A)).toEqual({ outcome: 'moved', previousAdminUserId: A });
    expect(opportunity.assignedAdminUserId).toBe(B);
    expect(opportunity.version).toBe(4);
    expect(written).toEqual([
      expect.objectContaining({
        action: 'crm.opportunity.assign',
        after: { assignedAdminUserId: B, operationId: OPERATION },
        event: expect.objectContaining({ payload: expect.objectContaining({ assignedAdminUserId: B, previousAdminUserId: A }) }),
      }),
    ]);
    expect(journal).toEqual([{ recordId: OPP, restore: { previousHolder: A } }]);
  });

  it('gives an Opportunity nobody holds to the recipient when the screen showed nobody', async () => {
    const { opportunity, reassign } = setup({ holder: null });
    expect(await reassign(null)).toEqual({ outcome: 'moved', previousAdminUserId: null });
    expect(opportunity.assignedAdminUserId).toBe(B);
  });

  it.each([
    ['the recipient already holds it', { holder: B }, A, { outcome: 'unchanged' }],
    ['somebody else holds it now', { holder: C }, A, { outcome: 'skipped', reason: 'no_longer_held' }],
    ['somebody took it that the screen showed as nobody’s', { holder: C }, null, { outcome: 'skipped', reason: 'no_longer_held' }],
    ['the recipient cannot reach its customer', { reach: false }, A, { outcome: 'skipped', reason: 'recipient_no_customer_access' }],
    ['it follows a quote', { paired: true }, A, { outcome: 'skipped', reason: 'follows_quote_not_changeable' }],
  ] as const)('writes nothing when %s', async (_case, options, expected, answer) => {
    const { opportunity, written, journal, reassign } = setup(options);
    const before = { ...opportunity };
    expect(await reassign(expected)).toEqual(answer);
    expect(opportunity).toEqual(before);
    expect(written.every((entry) => entry.skipAudit === true && entry.event === undefined)).toBe(true);
    expect(journal).toEqual([]);
  });

  it('tells nobody, while the single assignment still tells the new assignee', async () => {
    const bulk = setup();
    await bulk.reassign(A);
    expect(bulk.sent).toEqual([]);

    // Positive control: the same move through the single route's method writes the bell entry.
    const single = setup();
    await single.service.assign(OPP, B);
    expect(single.sent).toEqual([expect.objectContaining({ kind: 'crm.opportunity.assigned', targetAdminUserId: B, opportunityId: OPP })]);
  });
});
