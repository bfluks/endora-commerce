import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { withSystemScope } from '@endora-commerce/platform/tenancy';
import {
  setupBackendServer,
  teardownBackendServer,
  type BackendServerHandle,
} from '../../helpers/test-server.js';
import { TEST_CUSTOMER_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { StockLevel } from '../../helpers/package-entities.js';
import { SEED_PRODUCT_101_ID, SEED_PRODUCT_102_ID } from '../../helpers/seed-catalog.js';
import { CRM_SETTING_CODES } from '../../../../packages/modules/crm/src/manifest.js';
import {
  CRM_ADMIN,
  CRM_API,
  CRM_CUSTOMER,
  assignCrmSalesRep,
  changeOrderStatusAsOperator,
  restoreDefaultCrmWorkflow,
  seedCrmAdmin,
  setCrmMappings,
  setCrmSetting,
  submitCrmQuoteRequest,
  whenCrmEventSettled,
} from '../../helpers/seed-crm.js';
import { checkOutBasket, convertQuoteRequestToCart } from '../../helpers/quote-conversion.js';
import { topUpStock } from '../../helpers/seed-commerce.js';
import { holdCommand, waitUntilBlocked, type HeldCommand } from '../../helpers/hold-command.js';
import { connectionPool } from '../../helpers/connection-pool.js';

/**
 * `specs/209-quote-led-crm/` T035 (US3, FR-040 – FR-048, research R-06) — in quote-led mode a
 * quote's progress moves its Opportunity through the trigger mapping: shared, accepted,
 * converted, rejected, canceled, draft discarded, expired. Every trigger leaves an outcome row;
 * a closed Opportunity is never reopened; an Opportunity not created for the quote never moves.
 */
describe('crm quote-led mode — the quote’s progress moves its opportunity (US3)', () => {
  let h: BackendServerHandle;
  let rep: { adminUserId: string; undo: () => void };
  const published: Array<{ name: string; payload: Record<string, unknown> }> = [];
  const offs: Array<() => void> = [];

  const sql = <T>(statement: string, params: unknown[] = []) =>
    h.em().fork().getConnection().execute(statement, params) as Promise<T[]>;

  async function opportunityOf(quoteRequestId: string): Promise<string | null> {
    const [row] = await sql<{ opportunity_id: string | null }>(
      `select "opportunity_id" from "crm_quote_opportunities" where "quote_request_id" = ? and "state" = 'created'`,
      [quoteRequestId],
    );
    return row?.opportunity_id ?? null;
  }
  async function stageOf(opportunityId: string): Promise<string> {
    const [row] = await sql<{ status_code: string }>(`select "status_code" from "crm_opportunities" where "id" = ?`, [
      opportunityId,
    ]);
    return row!.status_code;
  }
  const outcomes = (opportunityId: string) =>
    sql<{ trigger_code: string; outcome: string; target_status_code: string | null; detail: string | null }>(
      `select "trigger_code", "outcome", "target_status_code", "detail" from "crm_quote_trigger_outcomes"
        where "opportunity_id" = ? order by "occurred_at", "trigger_code"`,
      [opportunityId],
    );
  const triggerMoves = (opportunityId: string) =>
    sql<{ to_status_code: string; cause: string; cause_trigger: string; cause_quote_request_id: string; reason: string | null }>(
      `select "to_status_code", "cause", "cause_trigger", "cause_quote_request_id", "reason"
         from "crm_opportunity_status_history" where "opportunity_id" = ? and "cause" = 'quote_trigger'
        order by "changed_at"`,
      [opportunityId],
    );
  const settle = (check: () => Promise<void>) => vi.waitFor(check, { timeout: 10_000, interval: 50 });

  async function adminVersion(id: string): Promise<number> {
    const res = await h.app.inject({ method: 'GET', url: `/api/v1/admin/quote-requests/${id}`, cookies: CRM_ADMIN });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { data: { version: number } }).data.version;
  }
  async function adminDraft(): Promise<string> {
    return whenCrmEventSettled(h, 'rfq.created_by_admin.v1', () => true, async () => {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/v1/admin/quote-requests',
        cookies: CRM_ADMIN,
        payload: {
          organizationId: TEST_ORGANIZATION_ID,
          customerAccountId: TEST_CUSTOMER_ID,
          items: [{ productId: SEED_PRODUCT_101_ID, quantity: 2, agreedUnitPrice: 10 }],
        },
      });
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { data: { id: string } }).data.id;
    });
  }
  async function customerRequest(): Promise<string> {
    const quote = await whenCrmEventSettled(h, 'rfq.created.v1', () => true, () => submitCrmQuoteRequest(h));
    return quote.id;
  }
  async function share(id: string): Promise<void> {
    const res = await h.app.inject({ method: 'POST', url: `/api/v1/admin/quote-requests/${id}/share`, cookies: CRM_ADMIN });
    expect(res.statusCode, res.body).toBe(200);
  }
  async function modify(id: string, agreedUnitPrice = 11): Promise<void> {
    const res = await h.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/quote-requests/${id}`,
      cookies: CRM_ADMIN,
      headers: { 'if-match': `"${await adminVersion(id)}"` },
      payload: { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 7, agreedUnitPrice }] },
    });
    expect(res.statusCode, res.body).toBe(200);
  }
  async function adminAct(id: string, act: 'approve' | 'cancel', payload: Record<string, unknown> = {}): Promise<void> {
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/admin/quote-requests/${id}/${act}`,
      cookies: CRM_ADMIN,
      headers: { 'if-match': `"${await adminVersion(id)}"` },
      payload,
    });
    expect(res.statusCode, res.body).toBe(200);
  }
  async function customerAct(id: string, act: 'accept-revision' | 'reject-revision', reason?: string): Promise<void> {
    const detail = await h.app.inject({ method: 'GET', url: `/api/v1/quote-requests/${id}`, cookies: CRM_CUSTOMER });
    const revision = (detail.json() as { data: { currentRevisionNumber: number } }).data.currentRevisionNumber;
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/quote-requests/${id}/${act}`,
      cookies: CRM_CUSTOMER,
      payload: { expectedRevisionNumber: revision, ...(reason !== undefined ? { reason } : {}) },
    });
    expect(res.statusCode, res.body).toBe(200);
  }
  const moveByHand = (opportunityId: string, to: string) =>
    h.app.inject({
      method: 'POST',
      url: `${CRM_API}/opportunities/${opportunityId}/transition`,
      cookies: CRM_ADMIN,
      payload: { to },
    });
  async function setMappings(entries: Record<string, string>): Promise<void> {
    const res = await h.app.inject({
      method: 'PUT',
      url: `${CRM_API}/quote-trigger-mappings`,
      cookies: CRM_ADMIN,
      payload: {
        mappings: Object.entries(entries).map(([triggerCode, opportunityStatusCode]) => ({ triggerCode, opportunityStatusCode })),
      },
    });
    expect(res.statusCode, res.body).toBe(200);
  }
  const SEEDED_MAPPINGS = {
    shared: 'shared',
    accepted: 'won',
    converted: 'won',
    rejected: 'lost',
    canceled: 'lost',
    draft_discarded: 'discarded',
    expired: 'expired',
  };
  const emitExpired = (rfqId: string) =>
    h.eventBus.emit('rfq.expired.v1' as never, {
      eventId: crypto.randomUUID(),
      occurredAt: new Date().toISOString(),
      rfqId,
    } as never);

  beforeAll(async () => {
    h = await setupBackendServer();
    await restoreDefaultCrmWorkflow(h.em());
    const em = h.em();
    em.create(StockLevel, {
      productId: SEED_PRODUCT_102_ID,
      warehouseId: '00000000-0000-4000-8000-00000000d017',
      onHand: 100,
      reserved: 0,
    });
    await em.flush();
    await topUpStock(em, [SEED_PRODUCT_101_ID, SEED_PRODUCT_102_ID]);
    rep = await seedCrmAdmin(h.em(), 'quote-led-trigger-rep', ['crm:read', 'crm:write']);
    await assignCrmSalesRep(h.em(), TEST_ORGANIZATION_ID, rep.adminUserId);
    for (const name of ['crm.opportunity.status_changed.v1', 'crm.opportunity.closed.v1']) {
      offs.push(
        h.eventBus.on(name as never, (payload: unknown) => {
          published.push({ name, payload: payload as Record<string, unknown> });
        }),
      );
    }
  });

  afterAll(async () => {
    for (const off of offs) off();
    rep.undo();
    await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, false);
    await setCrmSetting(h, CRM_SETTING_CODES.AUTO_CREATE_FROM_QUOTE_REQUESTS, false);
    await restoreDefaultCrmWorkflow(h.em());
    await teardownBackendServer(h);
  });

  let classic: { quoteRequestId: string; opportunityId: string };

  it('an opportunity a quote got before the mode is never moved by it (FR-048)', async () => {
    await setCrmSetting(h, CRM_SETTING_CODES.AUTO_CREATE_FROM_QUOTE_REQUESTS, true);
    const quoteRequestId = await customerRequest();
    await settle(async () => {
      const [link] = await sql<{ opportunity_id: string }>(
        `select "opportunity_id" from "crm_opportunity_links" where "document_kind" = 'quote_request' and "document_id" = ?`,
        [quoteRequestId],
      );
      expect(link).toBeDefined();
      classic = { quoteRequestId, opportunityId: link!.opportunity_id };
    });
    await setCrmSetting(h, CRM_SETTING_CODES.AUTO_CREATE_FROM_QUOTE_REQUESTS, false);
    await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, true);
    expect(['seeded', 'already-seeded']).toContain(
      await (h.container.resolve('crmQuoteLedSeedService') as { ensureSeeded(): Promise<string> }).ensureSeeded(),
    );

    await modify(classic.quoteRequestId);
    // Give the subscribers their turn, then look: nothing moved, nothing recorded.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await stageOf(classic.opportunityId)).toBe('new');
    expect(await outcomes(classic.opportunityId)).toEqual([]);

    // Nothing sets its stages, so an operator may choose every one, the shared one included.
    const byHand = await moveByHand(classic.opportunityId, 'shared');
    expect(byHand.statusCode, byHand.body).toBe(200);
  });

  it('shared: an operator shares a draft (scenario 1)', async () => {
    const id = await adminDraft();
    const opportunityId = (await opportunityOf(id))!;
    // An operator's edits of a draft are not a first response.
    await modify(id, 9);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await stageOf(opportunityId)).toBe('new');
    // Only the share sets the shared stage: by hand it is refused and nothing moves.
    const byHand = await moveByHand(opportunityId, 'shared');
    expect(byHand.statusCode, byHand.body).toBe(409);
    expect(byHand.json()).toMatchObject({ error: { code: 'CRM_QUOTE_LED_MANAGED', details: { code: 'shared_stage' } } });
    expect(await stageOf(opportunityId)).toBe('new');
    await share(id);
    await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
    expect(await triggerMoves(opportunityId)).toEqual([
      expect.objectContaining({ to_status_code: 'shared', cause: 'quote_trigger', cause_trigger: 'shared', cause_quote_request_id: id }),
    ]);
  });

  it('first response: an operator’s modify of a customer’s request fires shared, once (decision 3)', async () => {
    const id = await customerRequest();
    const opportunityId = (await opportunityOf(id))!;
    await modify(id);
    await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
    await modify(id, 12);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await outcomes(opportunityId)).filter((row) => row.trigger_code === 'shared')).toHaveLength(1);
    expect(await triggerMoves(opportunityId)).toHaveLength(1);

    // accepted by the customer (scenario 2), then converted (scenario 4): closed, so not moved again.
    await customerAct(id, 'accept-revision');
    await settle(async () => expect(await stageOf(opportunityId)).toBe('won'));
    await convertQuoteRequestToCart(h, id);
    await checkOutBasket(h);
    await settle(async () =>
      expect(await outcomes(opportunityId)).toEqual(
        expect.arrayContaining([expect.objectContaining({ trigger_code: 'converted', outcome: 'ignored_closed' })]),
      ),
    );
    expect(await stageOf(opportunityId)).toBe('won');
  });

  it('an operator approving an unanswered request is its first response, then its acceptance (scenario 3)', async () => {
    const id = await customerRequest();
    const opportunityId = (await opportunityOf(id))!;
    // Priced with the mode off, so the quote is still unanswered as CRM knows it.
    await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, false);
    try {
      await modify(id);
      await new Promise((resolve) => setTimeout(resolve, 200));
    } finally {
      await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, true);
    }
    expect(await stageOf(opportunityId)).toBe('new');
    await adminAct(id, 'approve');
    await settle(async () => expect(await stageOf(opportunityId)).toBe('won'));
    expect((await triggerMoves(opportunityId)).map((move) => move.cause_trigger)).toEqual(['shared', 'accepted']);
  });

  it('rejected with the customer’s words: kept in CRM, published nowhere (scenario 5, SEC-1)', async () => {
    const id = await customerRequest();
    const opportunityId = (await opportunityOf(id))!;
    await modify(id);
    await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
    await customerAct(id, 'reject-revision', 'Too expensive for us');
    await settle(async () => expect(await stageOf(opportunityId)).toBe('lost'));
    const moves = await triggerMoves(opportunityId);
    expect(moves.at(-1)).toMatchObject({ cause_trigger: 'rejected', reason: 'Too expensive for us' });
    const mine = published.filter((event) => event.payload['opportunityId'] === opportunityId);
    expect(mine.length).toBeGreaterThan(0);
    expect(JSON.stringify(mine)).not.toContain('Too expensive');
  });

  it('rejected without words: the trigger’s sentence', async () => {
    const id = await customerRequest();
    const opportunityId = (await opportunityOf(id))!;
    await modify(id);
    await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
    await customerAct(id, 'reject-revision');
    await settle(async () => expect(await stageOf(opportunityId)).toBe('lost'));
    expect(['The customer rejected the quote.', 'Klient odrzucił ofertę.']).toContain(
      (await triggerMoves(opportunityId)).at(-1)?.reason,
    );
  });

  it('canceled: an operator cancels a shared quote, with their reason (scenario 6)', async () => {
    const id = await adminDraft();
    const opportunityId = (await opportunityOf(id))!;
    await share(id);
    await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
    await adminAct(id, 'cancel', { reason: 'Duplicate request' });
    await settle(async () => expect(await stageOf(opportunityId)).toBe('lost'));
    expect((await triggerMoves(opportunityId)).at(-1)).toMatchObject({ cause_trigger: 'canceled', reason: 'Duplicate request' });
    // An operator's reason is theirs to publish.
    expect(JSON.stringify(published.filter((event) => event.payload['opportunityId'] === opportunityId))).toContain(
      'Duplicate request',
    );
  });

  it('H-8: an unanswered customer request an operator cancels is canceled', async () => {
    const id = await customerRequest();
    const opportunityId = (await opportunityOf(id))!;
    await adminAct(id, 'cancel');
    await settle(async () => expect(await stageOf(opportunityId)).toBe('lost'));
    expect((await triggerMoves(opportunityId)).map((move) => move.cause_trigger)).toEqual(['canceled']);
    expect((await triggerMoves(opportunityId)).at(-1)?.cause_trigger).toBe('canceled');
  });

  it('draft discarded: an operator cancels a draft never shared (scenario 7)', async () => {
    const id = await adminDraft();
    const opportunityId = (await opportunityOf(id))!;
    await adminAct(id, 'cancel');
    await settle(async () => expect(await stageOf(opportunityId)).toBe('discarded'));
    expect((await triggerMoves(opportunityId)).at(-1)?.cause_trigger).toBe('draft_discarded');
  });

  it('expired (scenario 9); a closed opportunity is not reopened (scenario 11)', async () => {
    const id = await adminDraft();
    const opportunityId = (await opportunityOf(id))!;
    emitExpired(id);
    await settle(async () => expect(await stageOf(opportunityId)).toBe('expired'));

    const won = await customerRequest();
    const wonOpportunity = (await opportunityOf(won))!;
    await modify(won);
    await settle(async () => expect(await stageOf(wonOpportunity)).toBe('shared'));
    await adminAct(won, 'approve');
    await settle(async () => expect(await stageOf(wonOpportunity)).toBe('won'));
    emitExpired(won);
    await settle(async () =>
      expect(await outcomes(wonOpportunity)).toEqual(
        expect.arrayContaining([expect.objectContaining({ trigger_code: 'expired', outcome: 'ignored_closed' })]),
      ),
    );
    expect(await stageOf(wonOpportunity)).toBe('won');
  });

  it('unmapped is recorded, and a move the workflow does not permit is recorded as skipped (scenarios 8, 10)', async () => {
    const { expired: _expired, ...withoutExpired } = SEEDED_MAPPINGS;
    await setMappings(withoutExpired);
    const unmapped = await adminDraft();
    const unmappedOpportunity = (await opportunityOf(unmapped))!;
    emitExpired(unmapped);
    await settle(async () =>
      expect(await outcomes(unmappedOpportunity)).toEqual([
        expect.objectContaining({ trigger_code: 'expired', outcome: 'unmapped', target_status_code: null }),
      ]),
    );
    expect(await stageOf(unmappedOpportunity)).toBe('new');

    // `new` → `proposal` is no edge of the stock workflow.
    await setMappings({ ...SEEDED_MAPPINGS, expired: 'proposal' });
    const refused = await adminDraft();
    const refusedOpportunity = (await opportunityOf(refused))!;
    emitExpired(refused);
    await settle(async () =>
      expect(await outcomes(refusedOpportunity)).toEqual([
        expect.objectContaining({ trigger_code: 'expired', outcome: 'skipped', detail: 'CRM_INVALID_TRANSITION' }),
      ]),
    );
    expect(await stageOf(refusedOpportunity)).toBe('new');

    // The same refusal again (the sweep's catch-up asks every tick): answered, nothing new written
    // — no growing pile of identical skipped rows in the history.
    type Fire = { fire: (quoteRequestId: string, trigger: string) => Promise<unknown> };
    const triggers = h.container.resolve<Fire>('crmQuoteTriggerService');
    for (let i = 0; i < 2; i += 1) {
      await expect(withSystemScope('test: the same refusal again', () => triggers.fire(refused, 'expired'))).resolves.toEqual({
        outcome: 'skipped',
        opportunityId: refusedOpportunity,
        code: 'CRM_INVALID_TRANSITION',
      });
    }
    expect(await outcomes(refusedOpportunity)).toEqual([
      expect.objectContaining({ trigger_code: 'expired', outcome: 'skipped', detail: 'CRM_INVALID_TRANSITION' }),
    ]);
    await setMappings(SEEDED_MAPPINGS);
  });

  it('the order-status mapping moves an open quote’s opportunity into a closing stage; once closed it is final (US3 10, Q2)', async () => {
    // Acceptance and conversion unmapped, so the opportunity is still open when its order arrives.
    const { accepted: _accepted, converted: _converted, ...openOnAcceptance } = SEEDED_MAPPINGS;
    await setMappings(openOnAcceptance);
    const mapped = await setCrmMappings(h, [
      { direction: 'order_to_opportunity', orderStatusCode: 'paid', opportunityStatusCode: 'won' },
      { direction: 'order_to_opportunity', orderStatusCode: 'cancelled', opportunityStatusCode: 'lost' },
    ]);
    expect(mapped.statusCode, mapped.body).toBe(200);
    try {
      const id = await customerRequest();
      const opportunityId = (await opportunityOf(id))!;
      await modify(id);
      await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
      await customerAct(id, 'accept-revision');
      await convertQuoteRequestToCart(h, id);
      const placed = await whenCrmEventSettled(h, 'order.created.v1', () => true, () => checkOutBasket(h));
      await settle(async () =>
        expect(
          await sql(`select "opportunity_id" from "crm_opportunity_links" where "document_kind" = 'order' and "document_id" = ?`, [
            placed.id,
          ]),
        ).toEqual([{ opportunity_id: opportunityId }]),
      );
      expect(await stageOf(opportunityId)).toBe('shared');

      // Not refused as `closing_stage`: the order-status mapping moves it, as today.
      await changeOrderStatusAsOperator(h, placed.id, 'paid');
      await settle(async () => expect(await stageOf(opportunityId)).toBe('won'));
      const [move] = await sql<{ cause: string }>(
        `select "cause" from "crm_opportunity_status_history" where "opportunity_id" = ? and "to_status_code" = 'won'`,
        [opportunityId],
      );
      expect(move?.cause).toBe('order_status');

      // Q2: the first closing stage reached by either mapping is final.
      await changeOrderStatusAsOperator(h, placed.id, 'cancelled');
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await stageOf(opportunityId)).toBe('won');
    } finally {
      await setCrmMappings(h, []);
      await setMappings(SEEDED_MAPPINGS);
    }
  });

  it('with the mode off nothing moves', async () => {
    const id = await adminDraft();
    const opportunityId = (await opportunityOf(id))!;
    await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, false);
    try {
      await share(id);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await stageOf(opportunityId)).toBe('new');
      expect(await outcomes(opportunityId)).toEqual([]);
    } finally {
      await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, true);
    }
  });

  /**
   * `specs/225-quote-decline-reasons/` T053 (FR-050, research R-13) — the two change triggers fire
   * once per change request, by its number; an event only wakes the handler and the quote's record
   * decides; every outcome is judged again under the Opportunity's lock, so whichever of two
   * handlers takes it first, the card never ends in *Being changed* once the quote moved on.
   */
  describe('the change triggers (specs/225-quote-decline-reasons)', () => {
    const CHANGE_MAPPINGS = { ...SEEDED_MAPPINGS, superseded: 'superseded', change_requested: 'being_changed', change_answered: 'shared' };
    const holds: HeldCommand[] = [];
    const hold = (action: string, gates: { before?: boolean; after?: boolean }) => {
      const held = holdCommand(h, action, gates);
      holds.push(held);
      return held;
    };
    type Change = { trigger: 'change_requested' | 'change_answered'; occurrence: number };
    type Triggers = {
      fire(quoteRequestId: string, trigger: string): Promise<unknown>;
      fireChange(quoteRequestId: string, change: Change): Promise<unknown>;
      catchUp(quote: unknown): Promise<unknown>;
    };
    const triggers = () => h.container.resolve<Triggers>('crmQuoteTriggerService');
    const asSystem = <T>(body: () => Promise<T>) => withSystemScope('test: a change trigger', body);
    const record = (id: string) =>
      asSystem(() => h.container.resolve<{ findRecord(id: string): Promise<unknown> }>('crmQuoteRequests').findRecord(id));
    const changeOutcomes = (opportunityId: string) =>
      sql<{ trigger_code: string; occurrence: number; outcome: string; target_status_code: string | null; detail: string | null }>(
        `select "trigger_code", "occurrence", "outcome", "target_status_code", "detail" from "crm_quote_change_outcomes"
          where "opportunity_id" = ? order by "occurred_at", "id"`,
        [opportunityId],
      );
    const changeMoves = async (opportunityId: string) =>
      (await triggerMoves(opportunityId)).map((move) => move.cause_trigger).filter((trigger) => trigger.startsWith('change_'));
    const COMMENT = 'S225 change comment: two deliveries';

    async function ask(id: string): Promise<void> {
      const detail = await h.app.inject({ method: 'GET', url: `/api/v1/quote-requests/${id}`, cookies: CRM_CUSTOMER });
      const revision = (detail.json() as { data: { currentRevisionNumber: number } }).data.currentRevisionNumber;
      const res = await h.app.inject({
        method: 'POST',
        url: `/api/v1/quote-requests/${id}/request-change`,
        cookies: CRM_CUSTOMER,
        payload: { expectedRevisionNumber: revision, comment: COMMENT },
      });
      expect(res.statusCode, res.body).toBe(200);
    }
    async function sharedQuote(): Promise<{ id: string; opportunityId: string }> {
      const id = await adminDraft();
      const opportunityId = (await opportunityOf(id))!;
      await share(id);
      await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
      return { id, opportunityId };
    }
    async function modeOff(body: () => Promise<void>): Promise<void> {
      await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, false);
      try {
        await body();
      } finally {
        await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, true);
      }
    }
    const emitChange = (name: 'rfq.change_requested.v1' | 'rfq.change_answered.v1', rfqId: string, changeRequestNumber: number) =>
      whenCrmEventSettled(h, name, (payload) => payload['rfqId'] === rfqId, async () =>
        h.eventBus.emit(name as never, {
          eventId: crypto.randomUUID(),
          occurredAt: new Date().toISOString(),
          rfqId,
          organizationId: TEST_ORGANIZATION_ID,
          ...(name === 'rfq.change_requested.v1'
            ? { customerAccountId: TEST_CUSTOMER_ID, revisionNumber: 1, changeRequestNumber }
            : { changeRequestNumber, answeredByQuoteRequestId: rfqId }),
        } as never),
      );

    beforeAll(async () => {
      await setCrmSetting(h, CRM_SETTING_CODES.QUOTE_LED_MODE, true);
      await h.container.resolve<{ ensureSeeded(): Promise<string> }>('crmQuoteLedSeedService').ensureSeeded();
      await setMappings(CHANGE_MAPPINGS);
    });
    afterEach(async () => {
      for (const held of holds.splice(0)) held.restore();
      await setMappings(CHANGE_MAPPINGS);
    });

    it('ask, revise, ask, revise moves the card four times, each change by its number, the comment nowhere', async () => {
      const { id, opportunityId } = await sharedQuote();
      for (let round = 1; round <= 2; round += 1) {
        await ask(id);
        await settle(async () => expect(await stageOf(opportunityId)).toBe('being_changed'));
        await modify(id, 10 + round);
        await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
      }
      expect(await changeMoves(opportunityId)).toEqual(['change_requested', 'change_answered', 'change_requested', 'change_answered']);
      expect(await changeOutcomes(opportunityId)).toEqual([
        { trigger_code: 'change_requested', occurrence: 1, outcome: 'applied', target_status_code: 'being_changed', detail: null },
        { trigger_code: 'change_answered', occurrence: 1, outcome: 'applied', target_status_code: 'shared', detail: null },
        { trigger_code: 'change_requested', occurrence: 2, outcome: 'applied', target_status_code: 'being_changed', detail: null },
        { trigger_code: 'change_answered', occurrence: 2, outcome: 'applied', target_status_code: 'shared', detail: null },
      ]);
      const history = await triggerMoves(opportunityId);
      expect(JSON.stringify(history)).not.toContain(COMMENT);
      const mine = published.filter((event) => event.payload['opportunityId'] === opportunityId);
      expect(mine.length).toBeGreaterThanOrEqual(4);
      expect(JSON.stringify(mine)).not.toContain(COMMENT);
    });

    it('the same event delivered twice moves the card once', async () => {
      const { id, opportunityId } = await sharedQuote();
      await ask(id);
      await settle(async () => expect(await stageOf(opportunityId)).toBe('being_changed'));
      await emitChange('rfq.change_requested.v1', id, 1);
      await emitChange('rfq.change_requested.v1', id, 1);
      expect(await changeMoves(opportunityId)).toEqual(['change_requested']);
      expect(await changeOutcomes(opportunityId)).toHaveLength(1);
    });

    it('more concurrent fires of one change than the pool has connections all settle, and the card moves once', async () => {
      const { id, opportunityId } = await sharedQuote();
      await modeOff(() => ask(id));
      const { max } = await connectionPool(h.em());
      const calls = Array.from({ length: max * 4 }, () =>
        asSystem(() => triggers().fireChange(id, { trigger: 'change_requested', occurrence: 1 })),
      );
      // A caller holding the row lock while it waits for a connection the waiters hold never ends.
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const stuck = new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error('the concurrent change triggers did not settle within 30 s')), 30_000);
      });
      try {
        await expect(Promise.race([Promise.all(calls), stuck])).resolves.toEqual(
          calls.map(() => ({ outcome: 'applied', opportunityId, to: 'being_changed' })),
        );
      } finally {
        clearTimeout(deadline);
      }
      expect(await changeMoves(opportunityId)).toEqual(['change_requested']);
      expect(await changeOutcomes(opportunityId)).toHaveLength(1);
    }, 60_000);

    it('an answer handled before its request leaves the card answered', async () => {
      const { id, opportunityId } = await sharedQuote();
      await modeOff(async () => {
        await ask(id);
        await modify(id);
      });
      await emitChange('rfq.change_answered.v1', id, 1);
      expect(await changeOutcomes(opportunityId)).toEqual([
        { trigger_code: 'change_answered', occurrence: 1, outcome: 'applied', target_status_code: 'shared', detail: null },
      ]);
      // The request's handler, as it judged before the answer: stale.
      await expect(asSystem(() => triggers().fireChange(id, { trigger: 'change_requested', occurrence: 1 }))).resolves.toEqual({
        outcome: 'overtaken',
      });
      await emitChange('rfq.change_requested.v1', id, 1);
      expect(await stageOf(opportunityId)).toBe('shared');
      expect(await changeMoves(opportunityId)).toEqual([]);
      expect(await changeOutcomes(opportunityId)).toHaveLength(1);
    });

    it('a share of a derived quote that keeps this one open answers the change and moves the card', async () => {
      const { id, opportunityId } = await sharedQuote();
      await ask(id);
      await settle(async () => expect(await stageOf(opportunityId)).toBe('being_changed'));
      const derived = await whenCrmEventSettled(h, 'rfq.created_by_admin.v1', () => true, async () => {
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/v1/admin/quote-requests',
          cookies: CRM_ADMIN,
          payload: {
            organizationId: TEST_ORGANIZATION_ID,
            customerAccountId: TEST_CUSTOMER_ID,
            baseQuoteRequestId: id,
            baseQuoteOnShare: 'keep_open',
            items: [{ productId: SEED_PRODUCT_101_ID, quantity: 3, agreedUnitPrice: 11 }],
          },
        });
        expect(res.statusCode, res.body).toBe(201);
        return (res.json() as { data: { id: string } }).data.id;
      });
      await share(derived);
      await settle(async () => expect(await stageOf(opportunityId)).toBe('shared'));
      expect(await changeMoves(opportunityId)).toEqual(['change_requested', 'change_answered']);
    });

    it('an unmapped change trigger moves nothing and is settled', async () => {
      const { change_requested: _unmapped, ...withoutRequest } = CHANGE_MAPPINGS;
      await setMappings(withoutRequest);
      const { id, opportunityId } = await sharedQuote();
      await ask(id);
      await settle(async () =>
        expect(await changeOutcomes(opportunityId)).toEqual([
          { trigger_code: 'change_requested', occurrence: 1, outcome: 'unmapped', target_status_code: null, detail: null },
        ]),
      );
      await expect(asSystem(() => triggers().fireChange(id, { trigger: 'change_requested', occurrence: 1 }))).resolves.toEqual({
        outcome: 'unmapped',
      });
      expect(await changeOutcomes(opportunityId)).toHaveLength(1);
      expect(await stageOf(opportunityId)).toBe('shared');
    });

    it('the sweep applies a missed change only while the record still owes it', async () => {
      const { id, opportunityId } = await sharedQuote();
      // Request 1 and its answer, both missed: only the answer is still owed.
      await modeOff(async () => {
        await ask(id);
        await modify(id);
      });
      await asSystem(async () => triggers().catchUp(await record(id)));
      expect(await changeOutcomes(opportunityId)).toEqual([
        { trigger_code: 'change_answered', occurrence: 1, outcome: 'applied', target_status_code: 'shared', detail: null },
      ]);
      expect(await stageOf(opportunityId)).toBe('shared');

      await modeOff(() => ask(id));
      await asSystem(async () => triggers().catchUp(await record(id)));
      expect(await stageOf(opportunityId)).toBe('being_changed');
      expect(await changeMoves(opportunityId)).toEqual(['change_requested']);
      await asSystem(async () => triggers().catchUp(await record(id)));
      expect(await changeOutcomes(opportunityId)).toHaveLength(2);
    });

    it('the same refusal of request 1 is recorded once, and that of request 2 again', async () => {
      // `shared` → `proposal` is no edge.
      await setMappings({ ...CHANGE_MAPPINGS, change_requested: 'proposal' });
      const { id, opportunityId } = await sharedQuote();
      await ask(id);
      await settle(async () => expect(await changeOutcomes(opportunityId)).toHaveLength(1));
      for (let i = 0; i < 2; i += 1) {
        await expect(asSystem(() => triggers().fireChange(id, { trigger: 'change_requested', occurrence: 1 }))).resolves.toEqual({
          outcome: 'skipped',
          opportunityId,
          code: 'CRM_INVALID_TRANSITION',
        });
      }
      await modify(id);
      await settle(async () => expect(await changeOutcomes(opportunityId)).toHaveLength(2));
      await ask(id);
      await settle(async () => expect(await changeOutcomes(opportunityId)).toHaveLength(3));
      expect((await changeOutcomes(opportunityId)).filter((row) => row.trigger_code === 'change_requested')).toEqual([
        { trigger_code: 'change_requested', occurrence: 1, outcome: 'skipped', target_status_code: 'proposal', detail: 'CRM_INVALID_TRANSITION' },
        { trigger_code: 'change_requested', occurrence: 2, outcome: 'skipped', target_status_code: 'proposal', detail: 'CRM_INVALID_TRANSITION' },
      ]);
    });

    describe('interleaved with a stale change_requested, on two connections, both orders', () => {
      const staleRequest = (id: string) => asSystem(() => triggers().fireChange(id, { trigger: 'change_requested', occurrence: 1 }));

      /** A quote asked to change and declined, both unseen by CRM; the decline's trigger unmapped. */
      async function declinedUnmapped() {
        const { rejected: _rejected, ...withoutRejected } = CHANGE_MAPPINGS;
        await setMappings(withoutRejected);
        const quote = await sharedQuote();
        await modeOff(async () => {
          await ask(quote.id);
          await customerAct(quote.id, 'reject-revision');
        });
        return quote;
      }
      const declineOutcome = async (opportunityId: string) =>
        (await outcomes(opportunityId)).filter((row) => row.trigger_code === 'rejected');

      it('a decline whose trigger is unmapped settles first: the request, waiting on the lock, moves nothing', async () => {
        const { id, opportunityId } = await declinedUnmapped();
        const decline = hold('crm.quote_trigger.outcome', { after: true });
        const declining = asSystem(() => triggers().fire(id, 'rejected'));
        await decline.atEnd;
        const requesting = staleRequest(id);
        await waitUntilBlocked(h.em().fork(), /for update/);
        decline.commit();
        await expect(declining).resolves.toEqual({ outcome: 'unmapped' });
        await expect(requesting).resolves.toEqual({ outcome: 'overtaken' });
        expect(await stageOf(opportunityId)).toBe('shared');
        expect(await changeOutcomes(opportunityId)).toEqual([]);
        expect(await declineOutcome(opportunityId)).toEqual([expect.objectContaining({ outcome: 'unmapped' })]);
      });

      it('the request takes the lock first: it asks the quote again, moves nothing, and the decline, waiting, settles', async () => {
        const { id, opportunityId } = await declinedUnmapped();
        const move = hold('crm.opportunity.transition', { after: true });
        const requesting = staleRequest(id);
        await move.atEnd;
        const declining = asSystem(() => triggers().fire(id, 'rejected'));
        await waitUntilBlocked(h.em().fork(), /for update/);
        move.commit();
        await expect(requesting).resolves.toEqual({ outcome: 'overtaken' });
        await expect(declining).resolves.toEqual({ outcome: 'unmapped' });
        expect(await stageOf(opportunityId)).toBe('shared');
        expect(await changeMoves(opportunityId)).toEqual([]);
        expect(await declineOutcome(opportunityId)).toEqual([expect.objectContaining({ outcome: 'unmapped' })]);
      });

      /** A quote asked to change and declined while its Opportunity was already closed. */
      async function declinedClosed() {
        const quote = await sharedQuote();
        await modeOff(async () => {
          await ask(quote.id);
          await customerAct(quote.id, 'reject-revision');
        });
        await sql(`update "crm_opportunities" set "status_code" = 'lost', "closed_at" = now(), "closed_kind" = 'lost' where "id" = ?`, [
          quote.opportunityId,
        ]);
        return quote;
      }

      it.each(['the decline first', 'the request first'] as const)(
        'against a decline ignored because the Opportunity is closed, %s: nothing moves',
        async (order) => {
          const { id, opportunityId } = await declinedClosed();
          const first = hold('crm.quote_trigger.outcome', { after: true });
          const leading = order === 'the decline first' ? asSystem(() => triggers().fire(id, 'rejected')) : staleRequest(id);
          await first.atEnd;
          const trailing = order === 'the decline first' ? staleRequest(id) : asSystem(() => triggers().fire(id, 'rejected'));
          await waitUntilBlocked(h.em().fork(), /for update/);
          first.commit();
          await Promise.all([leading, trailing]);
          expect(await stageOf(opportunityId)).toBe('lost');
          expect(await changeMoves(opportunityId)).toEqual([]);
          expect(await declineOutcome(opportunityId)).toEqual([expect.objectContaining({ outcome: 'ignored_closed' })]);
          // Settled first, the decline overtakes the request, which writes nothing; first itself, the request is ignored as closed.
          expect((await changeOutcomes(opportunityId)).map((row) => row.outcome)).toEqual(
            order === 'the decline first' ? [] : ['ignored_closed'],
          );
        },
      );

      it('an answer that finds the card at its stage settles first: the stale request, waiting, moves nothing', async () => {
        const { id, opportunityId } = await sharedQuote();
        await modeOff(async () => {
          await ask(id);
          await modify(id);
        });
        const answer = hold('crm.quote_trigger.outcome', { after: true });
        const answering = asSystem(() => triggers().fireChange(id, { trigger: 'change_answered', occurrence: 1 }));
        await answer.atEnd;
        const requesting = staleRequest(id);
        await waitUntilBlocked(h.em().fork(), /for update/);
        answer.commit();
        await expect(answering).resolves.toEqual({ outcome: 'applied', opportunityId, to: 'shared' });
        await expect(requesting).resolves.toEqual({ outcome: 'overtaken' });
        expect(await stageOf(opportunityId)).toBe('shared');
        expect(await changeMoves(opportunityId)).toEqual([]);
      });

      it('a closing trigger settled after the request looked and before its lock: the request, still owed by the record, moves nothing', async () => {
        const { expired: _expired, ...withoutExpired } = CHANGE_MAPPINGS;
        await setMappings(withoutExpired);
        const { id, opportunityId } = await sharedQuote();
        await modeOff(() => ask(id));
        const move = hold('crm.opportunity.transition', { before: true });
        const requesting = asSystem(() => triggers().fireChange(id, { trigger: 'change_requested', occurrence: 1 }));
        await move.atStart;
        // The record is not closed, so only the settled closing outcome, read under the lock, stops the request.
        await expect(asSystem(() => triggers().fire(id, 'expired'))).resolves.toEqual({ outcome: 'unmapped' });
        move.start();
        await expect(requesting).resolves.toEqual({ outcome: 'overtaken' });
        expect(await stageOf(opportunityId)).toBe('shared');
        expect(await changeOutcomes(opportunityId)).toEqual([]);
      });

      /**
       * The request's move written and not committed, the answer judged from the stage before it and
       * its outcome waiting for the lock: what the lock finds decides.
       */
      async function answerJudgedBeforeTheRequestCommits(id: string) {
        const move = hold('crm.opportunity.transition', { after: true });
        const outcome = hold('crm.quote_trigger.outcome', { before: true });
        const requesting = asSystem(() => triggers().fireChange(id, { trigger: 'change_requested', occurrence: 1 }));
        await move.atEnd;
        // A revision's change to the record, written directly: the route's own CRM work would wait on the held lock.
        await sql(
          `update "quote_requests" set "change_requested_at" = null, "awaiting_customer_revision_acceptance" = true where "id" = ?`,
          [id],
        );
        const answering = asSystem(() => triggers().fireChange(id, { trigger: 'change_answered', occurrence: 1 }));
        await outcome.atStart;
        move.commit();
        const requested = await requesting;
        outcome.start();
        return { requested, answered: await answering };
      }

      it('the request moves first while the answer judged the card at its stage: the answer judges again under the lock and moves it back', async () => {
        const { id, opportunityId } = await sharedQuote();
        await modeOff(() => ask(id));
        const { requested, answered } = await answerJudgedBeforeTheRequestCommits(id);
        expect(requested).toEqual({ outcome: 'applied', opportunityId, to: 'being_changed' });
        expect(answered).toEqual({ outcome: 'applied', opportunityId, to: 'shared' });
        expect(await stageOf(opportunityId)).toBe('shared');
        expect(await changeMoves(opportunityId)).toEqual(['change_requested', 'change_answered']);
      });

      describe('an answer refused from the stage it judged', () => {
        // `shared` → `proposal` is no edge; `being_changed` → `proposal` is added for these cases.
        const ANSWER_EDGE = ['being_changed', 'proposal'] as const;
        beforeAll(async () => {
          await sql(
            `insert into "crm_opportunity_status_transitions" ("id", "from_status_code", "to_status_code", "created_at")
             values (gen_random_uuid(), ?, ?, now())`,
            [...ANSWER_EDGE],
          );
        });
        afterAll(async () => {
          await sql(`delete from "crm_opportunity_status_transitions" where "from_status_code" = ? and "to_status_code" = ?`, [
            ...ANSWER_EDGE,
          ]);
        });

        it('while the request’s move is uncommitted: judged again from the stage the lock finds, it moves the card', async () => {
          await setMappings({ ...CHANGE_MAPPINGS, change_answered: 'proposal' });
          const { id, opportunityId } = await sharedQuote();
          await modeOff(() => ask(id));
          const { requested, answered } = await answerJudgedBeforeTheRequestCommits(id);
          expect(requested).toEqual({ outcome: 'applied', opportunityId, to: 'being_changed' });
          expect(answered).toEqual({ outcome: 'applied', opportunityId, to: 'proposal' });
          expect(await stageOf(opportunityId)).toBe('proposal');
          expect(await changeOutcomes(opportunityId)).toEqual([
            { trigger_code: 'change_requested', occurrence: 1, outcome: 'applied', target_status_code: 'being_changed', detail: null },
            { trigger_code: 'change_answered', occurrence: 1, outcome: 'applied', target_status_code: 'proposal', detail: null },
          ]);
        });

        it('settled before the stale request takes the lock: the refusal stands and the request moves nothing', async () => {
          await setMappings({ ...CHANGE_MAPPINGS, change_answered: 'proposal' });
          const { id, opportunityId } = await sharedQuote();
          await modeOff(async () => {
            await ask(id);
            await modify(id);
          });
          const answer = hold('crm.quote_trigger.outcome', { after: true });
          const answering = asSystem(() => triggers().fireChange(id, { trigger: 'change_answered', occurrence: 1 }));
          await answer.atEnd;
          const requesting = staleRequest(id);
          await waitUntilBlocked(h.em().fork(), /for update/);
          answer.commit();
          await expect(answering).resolves.toEqual({ outcome: 'skipped', opportunityId, code: 'CRM_INVALID_TRANSITION' });
          await expect(requesting).resolves.toEqual({ outcome: 'overtaken' });
          expect(await stageOf(opportunityId)).toBe('shared');
          expect(await changeOutcomes(opportunityId)).toEqual([
            { trigger_code: 'change_answered', occurrence: 1, outcome: 'skipped', target_status_code: 'proposal', detail: 'CRM_INVALID_TRANSITION' },
          ]);
        });
      });
    });
  });
});
