/**
 * `specs/228-bulk-owner-reassignment/` T032, T033 — the branches of `OpportunityBulkAssignService`
 * that the contract test cannot reach: a quote two ticked Opportunities share (the pairing table
 * holds one Opportunity per quote today, so this is the service's own promise), the options handed
 * to the quote's port, a fault of one record, a module switched off half-way, a recipient who may
 * not take quotes, the bell's failures, and an action with nobody behind it.
 */
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, type AdminUserRecord, type ReassignmentResult } from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';
import { ModuleDisabledError } from '@endora-commerce/platform/kernel';
import type { CrmNotification } from './crm-notifier.js';
import { opportunityNotFound } from './opportunity-access.js';
import type { OpportunityReassignment } from './opportunity-assignment-service.js';
import { OpportunityBulkAssignService, type OpportunityBulkAssignServiceDeps } from './opportunity-bulk-assign-service.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACTOR = id(1);
const A = id(2);
const B = id(3);
const ORG = id(4);
const QUOTE = id(5);
const [O1, O2, O3, O4] = [id(11), id(12), id(13), id(14)];

interface Options {
  paired?: Record<string, string>;
  permissions?: Record<string, string[]>;
  reassign?: (opportunityId: string) => Promise<OpportunityReassignment>;
  quoteReassign?: () => Promise<OpportunityReassignment>;
  seenQuote?: boolean;
  notify?: (notification: CrmNotification) => Promise<'recorded'>;
  people?: AdminUserRecord[];
  actor?: string | null;
  present?: (moduleId: string) => boolean;
}

const person = (personId: string, extra: Partial<AdminUserRecord> = {}) =>
  ({ id: personId, firstName: 'Bea', lastName: 'Recipient', email: 'b@x', status: 'active', deletedAt: null, ...extra }) as AdminUserRecord;

function setup(options: Options = {}) {
  const quoteCalls: Array<{ id: string; input: Record<string, unknown> }> = [];
  const sent: CrmNotification[] = [];
  const warned: Array<{ context: Record<string, unknown>; message: string }> = [];
  const people = new Map([A, B].map((personId) => [personId, person(personId)]));
  for (const extra of options.people ?? []) people.set(extra.id, extra);
  const deps: OpportunityBulkAssignServiceDeps = {
    emFactory: () => ({ findOne: async (_entity: unknown, where: { id: string }) => ({ id: where.id, organizationId: ORG, assignedAdminUserId: A }) }) as never,
    assignment: () => ({
      reassign: async (opportunityId: string) => (options.reassign ? options.reassign(opportunityId) : { outcome: 'moved', previousAdminUserId: A }),
    }),
    quoteLed: { activeQuotesOf: async () => new Map(Object.entries(options.paired ?? {}).map(([opp, quote]) => [opp, { id: quote, businessId: 'Q' }])) },
    quotes: {
      reassign: async (quoteId: string, input: Record<string, unknown>) => {
        quoteCalls.push({ id: quoteId, input });
        return options.quoteReassign ? options.quoteReassign() : { outcome: 'moved' };
      },
    } as never,
    quoteRecords: { findRecord: async () => (options.seenQuote ? ({ id: QUOTE } as never) : null) },
    adminUsers: {
      findById: async (personId: string) => people.get(personId) ?? null,
      findByIds: async (ids: readonly string[]) => ids.map((personId) => people.get(personId)).filter((found): found is AdminUserRecord => Boolean(found)),
    },
    permissions: { listPermissions: async (personId: string) => options.permissions?.[personId] ?? ['rfqs:handle'] },
    canReach: async () => true,
    notifier: {
      notify: async (notification: CrmNotification) => {
        if (options.notify) return options.notify(notification);
        sent.push(notification);
        return 'recorded';
      },
    },
    isPresent: options.present ?? (() => true),
    log: { warn: (context, message) => warned.push({ context, message }) },
    actor: () => (options.actor === undefined ? ACTOR : options.actor),
  };
  const service = new OpportunityBulkAssignService(deps);
  const run = (ids: string[]): Promise<ReassignmentResult> =>
    service.assign({ toAdminUserId: B, records: ids.map((opportunityId) => ({ id: opportunityId, expectedAdminUserId: A })) });
  return { run, quoteCalls, sent, warned };
}

describe('OpportunityBulkAssignService (228)', () => {
  it('writes a quote two ticked Opportunities share once, and hands its port the holder shown and orUnassigned', async () => {
    const { run, quoteCalls } = setup({ paired: { [O1]: QUOTE, [O2]: QUOTE } });
    const result = await run([O1, O2]);
    expect(result.records).toEqual([
      { id: O1, outcome: 'moved', follows: true },
      { id: O2, outcome: 'moved', follows: true },
    ]);
    expect(quoteCalls).toEqual([
      { id: QUOTE, input: { toAdminUserId: B, operationId: result.operationId, expectedAdminUserId: A, orUnassigned: true } },
    ]);
  });

  it('answers a quote the actor cannot see as not changeable, and a recipient who may not take quotes by what the actor sees', async () => {
    const hidden = setup({ paired: { [O1]: QUOTE }, quoteReassign: async () => Promise.reject(new HttpError(404, ERROR_CODES.NOT_FOUND, 'x')) });
    expect((await hidden.run([O1])).records).toEqual([{ id: O1, outcome: 'skipped', reason: 'follows_quote_not_changeable' }]);

    const noHandle = { [ACTOR]: ['rfqs:handle'], [B]: ['crm:read'] };
    const seen = setup({ paired: { [O1]: QUOTE }, permissions: noHandle, seenQuote: true });
    expect((await seen.run([O1])).records).toEqual([{ id: O1, outcome: 'skipped', reason: 'recipient_no_record_access' }]);
    const unseen = setup({ paired: { [O1]: QUOTE }, permissions: noHandle, seenQuote: false });
    expect((await unseen.run([O1])).records).toEqual([{ id: O1, outcome: 'skipped', reason: 'follows_quote_not_changeable' }]);
    expect([seen.quoteCalls, unseen.quoteCalls]).toEqual([[], []]);
  });

  it('answers quote_requests switched off on the way as off, and goes on', async () => {
    let on = true;
    const { run } = setup({
      paired: { [O1]: QUOTE },
      present: (moduleId) => moduleId !== 'quote_requests' || on,
      quoteReassign: async () => {
        on = false;
        throw new ModuleDisabledError('quote_requests');
      },
    });
    expect((await run([O1, O2])).records).toEqual([
      { id: O1, outcome: 'skipped', reason: 'follows_quote_not_changeable' },
      { id: O2, outcome: 'moved' },
    ]);
  });

  it('logs a fault of one record in full and stops nothing; a 404 is not available', async () => {
    const fault = new Error('deadlock');
    const { run, warned } = setup({
      reassign: async (opportunityId) => {
        if (opportunityId === O1) throw fault;
        if (opportunityId === O2) throw opportunityNotFound();
        return { outcome: 'moved', previousAdminUserId: A };
      },
    });
    expect((await run([O1, O2, O3])).records).toEqual([
      { id: O1, outcome: 'skipped', reason: 'could_not_change' },
      { id: O2, outcome: 'skipped', reason: 'not_available' },
      { id: O3, outcome: 'moved' },
    ]);
    expect(warned).toEqual([expect.objectContaining({ context: expect.objectContaining({ err: fault, opportunityId: O1 }) })]);
  });

  it('ends what is left as could not be changed when a module is switched off after a record moved, and still tells people', async () => {
    const { run, sent } = setup({
      reassign: async (opportunityId) => {
        if (opportunityId === O2) throw new ModuleDisabledError('crm');
        return { outcome: 'moved', previousAdminUserId: A };
      },
    });
    expect((await run([O1, O2, O3])).records).toEqual([
      { id: O1, outcome: 'moved' },
      { id: O2, outcome: 'skipped', reason: 'could_not_change' },
      { id: O3, outcome: 'skipped', reason: 'could_not_change' },
    ]);
    expect(sent.map((entry) => entry.targetAdminUserId).sort()).toEqual([A, B].sort());
  });

  it('fails the request when a module is switched off before anything moved', async () => {
    const { run } = setup({ reassign: async () => Promise.reject(new ModuleDisabledError('crm')) });
    await expect(run([O1])).rejects.toBeInstanceOf(ModuleDisabledError);
  });

  it('tells the recipient and the person replaced once each, with counts; nobody inactive; not the actor', async () => {
    const told = setup();
    await told.run([O1, O2, O3]);
    expect(told.sent).toEqual([
      expect.objectContaining({ kind: 'crm.opportunity.bulk_assigned', targetAdminUserId: B, linkPath: '/crm/opportunities?assignee=me', titleMessage: expect.objectContaining({ params: { opportunities: '3' } }) }),
      expect.objectContaining({ kind: 'crm.opportunity.bulk_assigned', targetAdminUserId: A, linkPath: null, titleMessage: expect.objectContaining({ params: { opportunities: '3', recipient: 'Bea Recipient' } }) }),
    ]);

    const inactive = setup({ people: [person(A, { status: 'inactive' } as Partial<AdminUserRecord>)] });
    await inactive.run([O1]);
    expect(inactive.sent.map((entry) => entry.targetAdminUserId)).toEqual([B]);

    const actorIsReplaced = setup({ actor: A });
    await actorIsReplaced.run([O1]);
    expect(actorIsReplaced.sent.map((entry) => entry.targetAdminUserId)).toEqual([B]);
  });

  it('keeps the answer when the bell fails, logging the failure with its error', async () => {
    const failure = new Error('bell store down');
    const { run, warned } = setup({ notify: async () => Promise.reject(failure) });
    expect((await run([O1])).counts).toEqual({ moved: 1, unchanged: 0, skipped: 0 });
    expect(warned).toHaveLength(2);
    expect(warned.every((entry) => entry.context['err'] === failure)).toBe(true);
  });

  it('refuses an action with nobody behind it, before anything is written', async () => {
    const { run, quoteCalls } = setup({ actor: null, paired: { [O4]: QUOTE } });
    await expect(run([O4])).rejects.toMatchObject({ statusCode: 403 });
    expect(quoteCalls).toEqual([]);
  });
});
