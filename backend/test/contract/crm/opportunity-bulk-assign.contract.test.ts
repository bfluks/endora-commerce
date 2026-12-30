import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RFQ_ASSIGNED_EVENT, type ReassignmentResult } from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ADMIN_ID, TEST_CUSTOMER_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { SEED_PRODUCT_101_ID } from '../../helpers/seed-catalog.js';
import { withModuleOff } from '../../helpers/off-state.js';
import { CRM_SETTING_CODES } from '../../../../packages/modules/crm/src/manifest.js';
import {
  assignToCrmBook,
  CRM_ADMIN,
  CRM_API,
  createCrmOpportunity,
  restoreDefaultCrmWorkflow,
  seedCrmAdmin,
  seedCrmOrganization,
  seedCrmSalesRep,
  setCrmSetting,
  whenCrmEventSettled,
} from '../../helpers/seed-crm.js';

const BULK = `${CRM_API}/opportunities/bulk/assign`;

/**
 * `specs/228-bulk-owner-reassignment/` T032 (`contracts/admin-api.md` §1; FR-011 to FR-013, FR-019,
 * FR-024) — `POST /api/v1/admin/crm/opportunities/bulk/assign`: its answers for Opportunities of
 * their own and for those that follow a quote (quote-led mode), its gate and its refusals.
 *
 * Classic Opportunities are created before the mode is switched on and stay unpaired; each paired
 * one is a quote's, raised by the platform administrator, who holds the quote and so the
 * Opportunity. Nothing here waits for a sweep: the follow runs in `rfq.assigned.v1`'s dispatch.
 */
describe('228 — opportunities in bulk: POST …/crm/opportunities/bulk/assign [contract]', () => {
  let h: BackendServerHandle;
  type Person = { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  let manager: Person;
  let noQuotes: Person;
  let b: Person;
  let c: Person;
  const classic: string[] = [];

  const sql = <T = Record<string, unknown>>(statement: string, params: unknown[] = []) =>
    h.em().fork().getConnection().execute(statement, params) as Promise<T[]>;
  const bulk = (cookies: Record<string, string>, payload: unknown) =>
    h.app.inject({ method: 'POST', url: BULK, cookies, payload: payload as Record<string, unknown> });
  const resultOf = (res: { statusCode: number; body: string; json: () => unknown }) => {
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: ReassignmentResult }).data;
  };
  const records = (ids: readonly string[], expectedAdminUserId: string | null = TEST_ADMIN_ID) =>
    ids.map((id) => ({ id, expectedAdminUserId }));
  const holderOf = async (table: 'crm_opportunities' | 'quote_requests', id: string) =>
    (await sql<{ assigned_admin_user_id: string | null }>(`select "assigned_admin_user_id" from "${table}" where "id" = ?`, [id]))[0]
      ?.assigned_admin_user_id;
  const entries = (action: string, id: string) =>
    sql<{ state_after: Record<string, unknown> }>(
      `select "state_after" from "audit_log_entries" where "action" = ? and "object_id" = ?`,
      [action, id],
    );
  const setVisibility = async (value: 'own' | 'everyone') => {
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/settings/quote_requests.visibility/value',
      cookies: CRM_ADMIN,
      payload: { scope: 'all', value },
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
  };

  /** A quote in the mode, raised and held by the platform administrator, and its Opportunity. */
  async function paired(): Promise<{ quoteRequestId: string; opportunityId: string }> {
    const quoteRequestId = await whenCrmEventSettled(h, 'rfq.created_by_admin.v1', () => true, async () => {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/admin/quote-requests',
        cookies: CRM_ADMIN,
        payload: {
          organizationId: TEST_ORGANIZATION_ID,
          customerAccountId: TEST_CUSTOMER_ID,
          items: [{ productId: SEED_PRODUCT_101_ID, quantity: 1, agreedUnitPrice: 10 }],
        },
      });
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { data: { id: string } }).data.id;
    });
    const [pair] = await sql<{ opportunity_id: string }>(
      `select "opportunity_id" from "crm_quote_opportunities" where "quote_request_id" = ? and "state" = 'created'`,
      [quoteRequestId],
    );
    expect(await holderOf('crm_opportunities', pair!.opportunity_id)).toBe(TEST_ADMIN_ID);
    return { quoteRequestId, opportunityId: pair!.opportunity_id };
  }

  beforeAll(async () => {
    h = await setupBackendServer();
    await restoreDefaultCrmWorkflow(h.em());
    manager = await seedCrmAdmin(h.em(), 'bulk-manager', ['crm:read', 'crm:write', 'rfqs:handle']);
    noQuotes = await seedCrmAdmin(h.em(), 'bulk-no-quotes', ['crm:read', 'crm:write']);
    b = await seedCrmAdmin(h.em(), 'bulk-b', ['crm:read', 'crm:write', 'rfqs:handle']);
    c = await seedCrmAdmin(h.em(), 'bulk-c', ['crm:read', 'crm:write', 'rfqs:handle']);
    for (let i = 0; i < 6; i += 1) classic.push((await createCrmOpportunity(h, { assignedAdminUserId: TEST_ADMIN_ID })).id);
    await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, true);
    await (h.container.resolve('crmQuoteLedSeedService') as { ensureSeeded(): Promise<string> }).ensureSeeded();
  }, 120_000);

  afterAll(async () => {
    await setVisibility('everyone');
    await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, false);
    await restoreDefaultCrmWorkflow(h.em());
    for (const person of [manager, noQuotes, b, c]) person.undo();
    await teardownBackendServer(h);
  });

  it('moves Opportunities of their own under one operation id, each with one entry, and leaves the one already the recipient’s', async () => {
    const [first, second, already] = classic as [string, string, string];
    await sql(`update "crm_opportunities" set "assigned_admin_user_id" = ? where "id" = ?`, [b.adminUserId, already]);

    const result = resultOf(await bulk(manager.cookies, { toAdminUserId: b.adminUserId, records: records([first, second, already]) }));

    expect(result.counts).toEqual({ moved: 2, unchanged: 1, skipped: 0 });
    expect(result.records).toEqual([
      { id: first, outcome: 'moved' },
      { id: second, outcome: 'moved' },
      { id: already, outcome: 'unchanged' },
    ]);
    for (const id of [first, second]) {
      expect(await holderOf('crm_opportunities', id)).toBe(b.adminUserId);
      expect((await entries('crm.opportunity.assign', id)).map((entry) => entry.state_after)).toEqual([
        { assignedAdminUserId: b.adminUserId, operationId: result.operationId },
      ]);
    }
    expect(await entries('crm.opportunity.assign', already)).toEqual([]);
  });

  it('moves a paired Opportunity by writing only its quote, answers it as following, and the Opportunity follows', async () => {
    const pair = await paired();

    const res = await whenCrmEventSettled(h, RFQ_ASSIGNED_EVENT, (event) => event['rfqId'] === pair.quoteRequestId, () =>
      bulk(manager.cookies, { toAdminUserId: b.adminUserId, records: records([pair.opportunityId]) }),
    );
    const result = resultOf(res);

    expect(result.records).toEqual([{ id: pair.opportunityId, outcome: 'moved', follows: true }]);
    expect(result.counts).toEqual({ moved: 1, unchanged: 0, skipped: 0 });
    expect(await holderOf('quote_requests', pair.quoteRequestId)).toBe(b.adminUserId);
    expect((await entries('quote_request.assign', pair.quoteRequestId)).map((entry) => entry.state_after['operationId'])).toEqual([
      result.operationId,
    ]);
    // Only the quote was written: the Opportunity changed by its follow, not by an assignment of its own.
    expect(await entries('crm.opportunity.assign', pair.opportunityId)).toEqual([]);
    expect(await holderOf('crm_opportunities', pair.opportunityId)).toBe(b.adminUserId);
  });

  it('answers alike without rfqs:handle, for a quote hidden from the actor and with quote_requests off, naming no quote', async () => {
    const pairs = [await paired(), await paired(), await paired()];
    const [withoutHandle, hidden, quotesOff] = pairs as [Awaited<ReturnType<typeof paired>>, Awaited<ReturnType<typeof paired>>, Awaited<ReturnType<typeof paired>>];
    const ask = (cookies: Record<string, string>, opportunityId: string) =>
      bulk(cookies, { toAdminUserId: b.adminUserId, records: records([opportunityId]) });

    const answers = [await ask(noQuotes.cookies, withoutHandle.opportunityId)];
    // `own`: the quote is neither the manager's nor of an Organization they look after.
    await setVisibility('own');
    try {
      const seen = await h.app.inject({ method: 'GET', url: `/api/v1/admin/quote-requests/${hidden.quoteRequestId}`, cookies: manager.cookies });
      expect(seen.statusCode).toBe(404);
      answers.push(await ask(manager.cookies, hidden.opportunityId));
    } finally {
      await setVisibility('everyone');
    }
    answers.push(await withModuleOff('quote_requests', 'deactivated', () => ask(manager.cookies, quotesOff.opportunityId)));

    for (const [index, res] of answers.entries()) {
      const pair = pairs[index]!;
      const data = resultOf(res);
      // The whole answer: an operation id, counts and the record as the request named it.
      expect(Object.keys(data).sort()).toEqual(['counts', 'operationId', 'records']);
      expect(data.records).toEqual([{ id: pair.opportunityId, outcome: 'skipped', reason: 'follows_quote_not_changeable' }]);
      expect(res.body).not.toContain(pair.quoteRequestId);
      expect(await holderOf('quote_requests', pair.quoteRequestId)).toBe(TEST_ADMIN_ID);
      expect(await holderOf('crm_opportunities', pair.opportunityId)).toBe(TEST_ADMIN_ID);
    }
    // Positive control: the same quote, asked by somebody who may change it, moves.
    expect(resultOf(await ask(manager.cookies, withoutHandle.opportunityId)).records[0]?.outcome).toBe('moved');
  });

  it('answers a hidden, a deleted and an unknown Opportunity alike — a paired one included — and moves the visible one', async () => {
    const ownOrganization = await seedCrmOrganization(h.em(), 'bulk-rep-own');
    const governed = await seedCrmOrganization(h.em(), 'bulk-rep-governed');
    const rep = await seedCrmSalesRep(h.em(), [ownOrganization], ['crm:read', 'crm:write', 'rfqs:handle']);
    // The quotes' Organization governed by somebody else, so out of the representative's reach.
    const unbook = await assignToCrmBook(h.em(), [TEST_ORGANIZATION_ID]);
    try {
      // Created with the mode off, as classic Opportunities: the mode refuses an operator's creation.
      await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, false);
      const visible = (await createCrmOpportunity(h, { organizationId: ownOrganization, assignedAdminUserId: TEST_ADMIN_ID })).id;
      const hidden = (await createCrmOpportunity(h, { organizationId: governed, assignedAdminUserId: TEST_ADMIN_ID })).id;
      const deleted = (await createCrmOpportunity(h, { organizationId: ownOrganization, assignedAdminUserId: TEST_ADMIN_ID })).id;
      await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, true);
      await sql(`delete from "crm_opportunities" where "id" = ?`, [deleted]);
      const hiddenPair = await paired();
      const opened = await h.app.inject({ method: 'GET', url: `${CRM_API}/opportunities/${hiddenPair.opportunityId}`, cookies: rep.cookies });
      expect(opened.statusCode, 'the paired Opportunity is out of the representative’s reach').toBe(404);
      const unknown = randomUUID();
      const ids = [hidden, visible, deleted, hiddenPair.opportunityId, unknown];

      const result = resultOf(await bulk(rep.cookies, { toAdminUserId: b.adminUserId, records: records(ids) }));

      expect(result.counts).toEqual({ moved: 1, unchanged: 0, skipped: 4 });
      expect(result.records).toEqual([
        { id: hidden, outcome: 'skipped', reason: 'not_available' },
        { id: visible, outcome: 'moved' },
        { id: deleted, outcome: 'skipped', reason: 'not_available' },
        { id: hiddenPair.opportunityId, outcome: 'skipped', reason: 'not_available' },
        { id: unknown, outcome: 'skipped', reason: 'not_available' },
      ]);
      expect(await holderOf('crm_opportunities', hidden)).toBe(TEST_ADMIN_ID);
      expect(await holderOf('quote_requests', hiddenPair.quoteRequestId)).toBe(TEST_ADMIN_ID);
    } finally {
      await unbook();
      rep.undo();
    }
  });

  it('does not overwrite a quote reassigned after the confirmation whose Opportunity has not followed yet', async () => {
    const pair = await paired();
    // Another operator's change that no event announced: the Opportunity still shows the holder of the confirmation.
    await sql(`update "quote_requests" set "assigned_admin_user_id" = ?, "version" = "version" + 1 where "id" = ?`, [
      c.adminUserId,
      pair.quoteRequestId,
    ]);

    const result = resultOf(await bulk(manager.cookies, { toAdminUserId: b.adminUserId, records: records([pair.opportunityId]) }));

    expect(result.records).toEqual([{ id: pair.opportunityId, outcome: 'skipped', reason: 'no_longer_held' }]);
    expect(await holderOf('quote_requests', pair.quoteRequestId)).toBe(c.adminUserId);
    expect(await entries('quote_request.assign', pair.quoteRequestId)).toEqual([]);
  });

  it('refuses an inactive, a removed and an unknown recipient with 422 CRM_ASSIGNEE_INVALID, writing nothing', async () => {
    const inactive = c.adminUserId;
    await sql(`update "admin_users" set "status" = 'inactive' where "id" = ?`, [inactive]);
    const removed = await seedCrmAdmin(h.em(), 'bulk-removed', ['crm:read']);
    await sql(`update "admin_users" set "deleted_at" = now() where "id" = ?`, [removed.adminUserId]);
    const target = classic[3]!;
    try {
      for (const toAdminUserId of [inactive, removed.adminUserId, randomUUID()]) {
        const res = await bulk(manager.cookies, { toAdminUserId, records: records([target]) });
        expect(res.statusCode, res.body).toBe(422);
        expect(res.json()).toMatchObject({ error: { code: 'CRM_ASSIGNEE_INVALID' } });
      }
      expect(await holderOf('crm_opportunities', target)).toBe(TEST_ADMIN_ID);
      expect(await entries('crm.opportunity.assign', target)).toEqual([]);
    } finally {
      await sql(`update "admin_users" set "status" = 'active' where "id" = ?`, [inactive]);
      removed.undo();
    }
  });

  it('is behind crm:write, and refuses 0, 201 and a repeated record with 400', async () => {
    const reader = await seedCrmAdmin(h.em(), 'bulk-reader', ['crm:read', 'rfqs:handle']);
    try {
      const target = classic[4]!;
      const forbidden = await bulk(reader.cookies, { toAdminUserId: b.adminUserId, records: records([target]) });
      expect(forbidden.statusCode, forbidden.body).toBe(403);
      for (const list of [[], Array.from({ length: 201 }, () => randomUUID()), [target, target]]) {
        const res = await bulk(manager.cookies, { toAdminUserId: b.adminUserId, records: records(list) });
        expect(res.statusCode, res.body).toBe(400);
      }
      expect(await holderOf('crm_opportunities', target)).toBe(TEST_ADMIN_ID);
    } finally {
      reader.undo();
    }
  });
});
