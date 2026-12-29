import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  RFQ_CHANGE_REQUESTED_EVENT,
  type QuoteRequestReadPort,
} from '@endora-commerce/contracts';
import { withSystemScope, withSystemScopeActingFor } from '@endora-commerce/platform/tenancy';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { holdCommand, waitUntilBlocked, type HeldCommand } from '../../helpers/hold-command.js';
import {
  CUSTOMER_COOKIES,
  OTHER_TEST_ORGANIZATION_ID,
  OTHER_TEST_CUSTOMER_ID,
  TEST_ADMIN_ID,
  TEST_CUSTOMER_ID,
  TEST_ORGANIZATION_ID,
} from '../../helpers/test-actors.js';
import { SEED_PRODUCT_101_ID } from '../../helpers/seed-catalog.js';
import { seedOtherTestCustomer } from '../../helpers/seed-organizations.js';
import { shareQuoteRequestForTest } from '../../helpers/quote-request-share.js';
import { ageQuoteRequest } from '../../helpers/quote-request-age.js';
import { checkOutBasket, convertQuoteRequestToCart, whenOrderCreatedSettled } from '../../helpers/quote-conversion.js';
import { composedOrganizationParticipant } from '../../helpers/organization-merge-conformance.js';
import type {
  RfqExpiryRule,
  RfqExpiryWorker,
  RfqExpiryWorkerDeps,
} from '../../../../packages/modules/quote_requests/src/backend/services/rfq-expiry-worker.js';

/**
 * `specs/225-quote-decline-reasons/` T016 – T018 (FR-030 – FR-033, FR-036, FR-037, FR-065, SC-006;
 * research R-04, R-05) — the customer's change request: when it may be asked, what ends it, the
 * order of its refusals, and its races, each overlap forced in both orders.
 *
 * A file of its own: `negotiation-loop.test.ts` hosts the nearest flow but stays unedited as the
 * evidence of SC-004.
 */
const ADMIN = { b2b_session: 'stub-admin-session' };
const CUSTOMER = { b2b_session: 'stub-customer-session' };
const QR = '/api/v1/admin/quote-requests';
const CQ = '/api/v1/quote-requests';
const UNKNOWN = '00000000-0000-4000-8000-0000002251ff';

/** A transition's row lock (`lockUnchangedRow`). */
const WAITS_ON_TRANSITION_LOCK = /select "version", "status" from "quote_requests"/i;
/** The share's row locks, both quotes in id order. */
const SHARE_WAITS_ON_ROWS = /from "quote_requests"[\s\S]*order by "id" for update/i;

type Origin = 'admin' | 'customer';

describe('quote_requests — the customer asks for a change', () => {
  let h: BackendServerHandle;
  const helds: HeldCommand[] = [];

  const sql = <T = unknown>(statement: string, params: unknown[] = []): Promise<T> =>
    h.em().fork().getConnection().execute(statement, params) as Promise<T>;
  const inject = (method: 'GET' | 'POST' | 'PATCH', url: string, cookies: Record<string, string>, payload?: unknown, headers?: Record<string, string>) =>
    h.app.inject({ method, url, cookies, ...(headers ? { headers } : {}), ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
  const codeOf = (res: { body: string }) => (JSON.parse(res.body) as { error?: { code: string } }).error?.code;
  const normalised = (body: string, id: string) => body.replace(/"(requestId|traceId)":"[^"]*"/g, '"$1":"-"').split(id).join('<id>');
  const held = (action: string) => {
    const hold = holdCommand(h, action, { after: true });
    helds.push(hold);
    return hold;
  };

  const row = async (id: string) =>
    (
      await sql<
        Array<{
          status: string;
          version: number;
          awaiting: boolean;
          change_requested_at: Date | null;
          change_request_number: number;
          expires_at: Date | null;
          current_revision_number: number;
        }>
      >(
        `select "status", "version", "awaiting_customer_revision_acceptance" as "awaiting", "change_requested_at", "change_request_number",
                "expires_at", "current_revision_number" from "quote_requests" where "id" = ?`,
        [id],
      )
    )[0]!;
  const changeEntries = async (id: string) =>
    (await sql<Array<{ n: number }>>(`select count(*)::int as "n" from "quote_request_events" where "quote_request_id" = ? and "event_type" = 'change-requested'`, [id]))[0]!.n;
  const customerDetail = async (id: string) =>
    ((await inject('GET', `${CQ}/${id}`, CUSTOMER)).json() as { data: Record<string, unknown> & { currentRevisionNumber: number } }).data;
  const beingChanged = async (id: string) => (await customerDetail(id))['beingChanged'];
  const revisionOf = async (id: string) => (await row(id)).current_revision_number;

  /** An operator's quote, shared, its offer awaiting the customer. */
  async function operatorQuote(organizationId = TEST_ORGANIZATION_ID, customerAccountId = TEST_CUSTOMER_ID, shared = true) {
    const created = await inject('POST', QR, ADMIN, {
      organizationId,
      customerAccountId,
      items: [{ productId: SEED_PRODUCT_101_ID, quantity: 2, agreedUnitPrice: 10 }],
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = (created.json() as { data: { id: string } }).data;
    if (shared) await shareQuoteRequestForTest(h.app, id);
    return id;
  }

  /** A customer's own request; `answered` revises it with a priced offer. */
  async function customerRequest(answered = true) {
    const created = await inject('POST', CQ, CUSTOMER, { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 3 }] });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = (created.json() as { data: { id: string } }).data;
    if (answered) await revise(id);
    return id;
  }

  async function quoteOf(origin: Origin): Promise<string> {
    return origin === 'admin' ? operatorQuote() : customerRequest();
  }

  const revise = async (id: string, ifMatch?: number) => {
    const res = await inject(
      'PATCH',
      `${QR}/${id}`,
      ADMIN,
      { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 3, agreedUnitPrice: 9 }] },
      ifMatch === undefined ? undefined : { 'if-match': `"${ifMatch}"` },
    );
    return res;
  };
  const ask = async (id: string, comment = 'Two deliveries, please', revision?: number) =>
    inject('POST', `${CQ}/${id}/request-change`, CUSTOMER, { expectedRevisionNumber: revision ?? (await revisionOf(id)), comment });
  const accept = async (id: string, revision?: number) =>
    inject('POST', `${CQ}/${id}/accept-revision`, CUSTOMER, { expectedRevisionNumber: revision ?? (await revisionOf(id)) });
  const reject = async (id: string) => inject('POST', `${CQ}/${id}/reject-revision`, CUSTOMER, { expectedRevisionNumber: await revisionOf(id) });
  const cancel = (id: string) => inject('POST', `${QR}/${id}/cancel`, ADMIN, {});
  const approve = (id: string) => inject('POST', `${QR}/${id}/approve`, ADMIN, {});

  async function asked(id: string): Promise<void> {
    const res = await ask(id);
    expect(res.statusCode, res.body).toBe(200);
  }

  /** A sweep whose rule reaches only quotes nobody touched for `days` days. */
  async function expirySweep(days: number) {
    const handle = (h.container.resolve('quoteRequests') as { handle(): { expiryWorker: RfqExpiryWorker } }).handle();
    const worker = handle.expiryWorker;
    const Worker = worker.constructor as new (deps: RfqExpiryWorkerDeps) => RfqExpiryWorker;
    const deps = (worker as unknown as { deps: RfqExpiryWorkerDeps }).deps;
    const channels = await sql<Array<{ sales_channel_id: string }>>(`select distinct "sales_channel_id" from "quote_requests" where "sales_channel_id" is not null`);
    const rule: RfqExpiryRule = { byChannel: new Map(channels.map((c) => [c.sales_channel_id, days])), withoutChannel: days };
    return new Worker({ ...deps, resolveExpiryRule: async () => rule }).sweep();
  }
  const longAgo = () => new Date(Date.now() - 3650 * 24 * 60 * 60 * 1000);

  async function derive(base: string, baseQuoteOnShare: 'close' | 'keep_open'): Promise<string> {
    const res = await inject('POST', QR, ADMIN, {
      organizationId: TEST_ORGANIZATION_ID,
      customerAccountId: TEST_CUSTOMER_ID,
      baseQuoteRequestId: base,
      baseQuoteOnShare,
      items: [{ productId: SEED_PRODUCT_101_ID, quantity: 3, agreedUnitPrice: 11 }],
    });
    expect(res.statusCode, res.body).toBe(201);
    return (res.json() as { data: { id: string } }).data.id;
  }
  const share = (id: string) => inject('POST', `${QR}/${id}/share`, ADMIN, {});

  beforeAll(async () => {
    h = await setupBackendServer();
    await seedOtherTestCustomer(h.em().fork());
  }, 120_000);
  afterEach(() => {
    for (const hold of helds.splice(0)) hold.restore();
  });
  afterAll(async () => teardownBackendServer(h));

  describe.each(['admin', 'customer'] as const)('a quote created by %s', (origin) => {
    it('asking ends the wait, keeps the status and the validity date, and reads as being changed on both sides', async () => {
      const id = await quoteOf(origin);
      const before = await row(id);
      expect(before.awaiting).toBe(true);
      await asked(id);

      const after = await row(id);
      expect(after).toMatchObject({ status: before.status, awaiting: false, change_request_number: 1, version: before.version + 1 });
      expect(after.expires_at).toEqual(before.expires_at);
      expect(after.change_requested_at).not.toBeNull();
      expect(await beingChanged(id)).toBe(true);
      const admin = ((await inject('GET', `${QR}/${id}`, ADMIN)).json() as { data: Record<string, unknown> }).data;
      expect(admin).toMatchObject({ beingChanged: true, changeRequest: { comment: 'Two deliveries, please', requestedBy: { displayName: expect.any(String) } } });
    });

    it('accept is refused with RFQ_BEING_CHANGED and writes nothing; decline is allowed and ends the state', async () => {
      const id = await quoteOf(origin);
      await asked(id);
      const before = await row(id);
      const refused = await accept(id);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(codeOf(refused)).toBe(ERROR_CODES.RFQ_BEING_CHANGED);
      expect(await row(id)).toEqual(before);

      const declined = await reject(id);
      expect(declined.statusCode, declined.body).toBe(200);
      expect((await row(id)).status).toBe('Canceled');
      expect(await beingChanged(id)).toBe(false);
    });

    it('the customer cannot edit the lines while the quote is being changed', async () => {
      const id = await quoteOf(origin);
      await asked(id);
      const before = await row(id);
      const edit = await inject('PATCH', `${CQ}/${id}`, CUSTOMER, { items: [{ productId: SEED_PRODUCT_101_ID, quantity: 99 }] });
      expect(edit.statusCode, edit.body).toBe(409);
      expect(await row(id)).toEqual(before);
    });

    it('a revision ends the state and the offer awaits again; a second request after it is numbered 2', async () => {
      const id = await quoteOf(origin);
      await asked(id);
      const revised = await revise(id);
      expect(revised.statusCode, revised.body).toBe(200);
      expect(await row(id)).toMatchObject({ awaiting: true, change_requested_at: null, change_request_number: 1 });
      expect(await beingChanged(id)).toBe(false);

      await asked(id);
      expect(await row(id)).toMatchObject({ change_request_number: 2, awaiting: false });
      expect(await changeEntries(id)).toBe(2);
    });

    it('cancel, expiry and a share that closes it each end the state', async () => {
      const canceled = await quoteOf(origin);
      await asked(canceled);
      expect((await cancel(canceled)).statusCode).toBe(200);
      expect(await beingChanged(canceled)).toBe(false);

      const expired = await quoteOf(origin);
      await asked(expired);
      await sql(`update "quote_requests" set "expires_at" = null where "id" = ?`, [expired]);
      await ageQuoteRequest(h.em(), expired, longAgo());
      expect((await expirySweep(3000)).failedCount).toBe(0);
      expect((await row(expired)).status).toBe('Expired');
      expect(await beingChanged(expired)).toBe(false);

      const superseded = await quoteOf(origin);
      await asked(superseded);
      expect((await share(await derive(superseded, 'close'))).statusCode).toBe(200);
      expect((await row(superseded)).status).toBe('Superseded');
      const record = await withSystemScopeActingFor(TEST_ADMIN_ID, 'specs/225-quote-decline-reasons test', () =>
        h.container.resolve<QuoteRequestReadPort>('quoteRequestReadPort').findById(superseded),
      );
      expect(record).toMatchObject({ beingChanged: false, changeRequestNumber: 1 });
    });

    it('an offer past its validity date may still be asked about; accept then answers RFQ_BEING_CHANGED, not the 410 of a lapsed offer (FR-033)', async () => {
      const lapse = (quote: string) => sql(`update "quote_requests" set "expires_at" = now() - interval '1 day' where "id" = ?`, [quote]);
      // Control: the same lapsed offer, not being changed, is refused as lapsed.
      const control = await quoteOf(origin);
      await lapse(control);
      const lapsed = await accept(control);
      expect(lapsed.statusCode, lapsed.body).toBe(410);
      expect(codeOf(lapsed)).toBe(ERROR_CODES.RFQ_EXPIRED);

      const id = await quoteOf(origin);
      await lapse(id);
      const res = await ask(id);
      expect(res.statusCode, res.body).toBe(200);
      expect((await row(id)).status).not.toBe('Expired');
      const before = await row(id);
      const refused = await accept(id);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(codeOf(refused)).toBe(ERROR_CODES.RFQ_BEING_CHANGED);
      expect(await row(id)).toEqual(before);
    });

    it('refuses on an older revision, and when already asked, writing nothing', async () => {
      const id = await quoteOf(origin);
      const stale = await revisionOf(id);
      expect((await revise(id)).statusCode).toBe(200);
      const before = await row(id);
      const older = await ask(id, 'x', stale);
      expect(older.statusCode, older.body).toBe(409);
      expect(codeOf(older)).toBe(ERROR_CODES.VERSION_CONFLICT);
      expect(await row(id)).toEqual(before);

      await asked(id);
      const again = await row(id);
      const second = await ask(id);
      expect(codeOf(second)).toBe(ERROR_CODES.RFQ_CHANGE_ALREADY_REQUESTED);
      expect(await row(id)).toEqual(again);
      expect(await changeEntries(id)).toBe(1);
    });

    it('refuses a closed or an accepted quote with RFQ_NO_OFFER_TO_CHANGE', async () => {
      const closed = await quoteOf(origin);
      expect((await cancel(closed)).statusCode).toBe(200);
      expect(codeOf(await ask(closed))).toBe(ERROR_CODES.RFQ_NO_OFFER_TO_CHANGE);

      const accepted = await quoteOf(origin);
      const res = await accept(accepted);
      expect(res.statusCode, res.body).toBe(200);
      expect(codeOf(await ask(accepted))).toBe(ERROR_CODES.RFQ_NO_OFFER_TO_CHANGE);
      expect(await changeEntries(accepted)).toBe(0);
    });
  });

  it('refuses a request the seller has not answered yet', async () => {
    const id = await customerRequest(false);
    const before = await row(id);
    const res = await ask(id);
    expect(res.statusCode, res.body).toBe(409);
    expect(codeOf(res)).toBe(ERROR_CODES.RFQ_NO_OFFER_TO_CHANGE);
    expect(await row(id)).toEqual(before);
  });

  it("an operator's approval ends the state of a customer's request", async () => {
    const id = await customerRequest();
    await asked(id);
    const res = await approve(id);
    expect(res.statusCode, res.body).toBe(200);
    expect(await beingChanged(id)).toBe(false);
  });

  /**
   * T016 — completion by an order. An order is placed only from a basket converted from an *Approved*
   * quote (`assertApprovedForBasket`, rfq-service.ts `convertToOrder`), and a quote being changed
   * reaches *Approved* only by the operator's approval — the customer's accept is refused — which
   * already ends the state. So the nearest reachable case: asked, approved, converted, ordered, and
   * completed by the real `order.created.v1` reaction.
   */
  it('an order placed after the approval completes the quote: Completed, not being changed, the change request kept', async () => {
    const id = await customerRequest();
    await asked(id);
    expect((await approve(id)).statusCode).toBe(200);
    await sql(`update "stock_levels" set "on_hand" = 100000 where "product_id" = ?`, [SEED_PRODUCT_101_ID]);
    await sql(`update "carts" set "status" = 'completed' where "customer_account_id" = ? and "status" = 'active'`, [TEST_CUSTOMER_ID]);
    await convertQuoteRequestToCart(h, id);
    const order = await whenOrderCreatedSettled(h, () => checkOutBasket(h));

    const completed = await sql<Array<{ status: string; converted_order_id: string | null; change_request_number: number }>>(
      `select "status", "converted_order_id", "change_request_number" from "quote_requests" where "id" = ?`,
      [id],
    );
    expect(completed[0]).toEqual({ status: 'Completed', converted_order_id: order.id, change_request_number: 1 });
    expect(await beingChanged(id)).toBe(false);
    const admin = ((await inject('GET', `${QR}/${id}`, ADMIN)).json() as { data: Record<string, unknown> }).data;
    expect(admin).toMatchObject({ status: 'Completed', beingChanged: false, changeRequest: null });
    const record = await withSystemScopeActingFor(TEST_ADMIN_ID, 'specs/225-quote-decline-reasons test', () =>
      h.container.resolve<QuoteRequestReadPort>('quoteRequestReadPort').findById(id),
    );
    expect(record).toMatchObject({ status: 'Completed', beingChanged: false, changeRequestNumber: 1 });
    expect(await changeEntries(id)).toBe(1);
  });

  /**
   * T016 — an Organization merge keeps the state. The quote's Organization is merged into the test
   * Organization by the composed `quote_requests` records participant; its buyer, whose account a merge
   * moves to the survivor, is the customer who sees it afterwards.
   */
  it('an Organization merge keeps the change request, its number and comment; accept still answers RFQ_BEING_CHANGED', async () => {
    const OTHER = { b2b_session: 'stub-customer-session-other-org' };
    const MOVED = { b2b_session: `stub-225-merged-buyer-${Date.now()}` };
    const COMMENT = 'S225 merge-proof comment';
    const id = await operatorQuote(OTHER_TEST_ORGANIZATION_ID, OTHER_TEST_CUSTOMER_ID);
    const revision = await revisionOf(id);
    const res = await inject('POST', `${CQ}/${id}/request-change`, OTHER, { expectedRevisionNumber: revision, comment: COMMENT });
    expect(res.statusCode, res.body).toBe(200);
    const before = await row(id);
    const notes = () =>
      sql<Array<{ note: string }>>(
        `select "payload" ->> 'note' as "note" from "quote_request_events" where "quote_request_id" = ? and "event_type" = 'change-requested'`,
        [id],
      );
    expect(await notes()).toEqual([{ note: COMMENT }]);

    const participant = composedOrganizationParticipant(h, 'quote_requests', 'organization-records');
    const mergeId = randomUUID();
    for (let moved = -1; moved !== 0; ) {
      ({ moved } = await withSystemScope('specs/225-quote-decline-reasons: an Organization merge', () =>
        participant.applyBatch({ mergeId, hostType: 'organization', survivorId: TEST_ORGANIZATION_ID, loserId: OTHER_TEST_ORGANIZATION_ID, hostContext: {}, batchSize: 500 }),
      ));
    }
    const orgOf = async () => (await sql<Array<{ organization_id: string }>>(`select "organization_id" from "quote_requests" where "id" = ?`, [id]))[0]!.organization_id;
    expect(await orgOf()).toBe(TEST_ORGANIZATION_ID);
    const after = await row(id);
    expect(after).toMatchObject({
      status: before.status,
      awaiting: false,
      change_request_number: 1,
      change_requested_at: before.change_requested_at,
      current_revision_number: before.current_revision_number,
    });
    expect(await notes()).toEqual([{ note: COMMENT }]);

    CUSTOMER_COOKIES[MOVED.b2b_session] = { customerAccountId: OTHER_TEST_CUSTOMER_ID, organizationId: TEST_ORGANIZATION_ID };
    try {
      // Control: from the merged-away Organization the quote is gone.
      expect((await inject('GET', `${CQ}/${id}`, OTHER)).statusCode).toBe(404);
      const detail = ((await inject('GET', `${CQ}/${id}`, MOVED)).json() as { data: Record<string, unknown> }).data;
      expect(detail).toMatchObject({ beingChanged: true, changeRequest: { comment: COMMENT } });
      const admin = ((await inject('GET', `${QR}/${id}`, ADMIN)).json() as { data: Record<string, unknown> }).data;
      expect(admin).toMatchObject({ beingChanged: true, changeRequest: { comment: COMMENT } });
      const atMerge = await row(id);
      const refused = await inject('POST', `${CQ}/${id}/accept-revision`, MOVED, { expectedRevisionNumber: await revisionOf(id) });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(codeOf(refused)).toBe(ERROR_CODES.RFQ_BEING_CHANGED);
      expect(await row(id)).toEqual(atMerge);
    } finally {
      delete CUSTOMER_COOKIES[MOVED.b2b_session];
    }
  });

  it('Submit again leaves the quote being changed', async () => {
    const id = await customerRequest();
    await asked(id);
    const again = await inject('POST', `${CQ}/${id}/resubmit`, CUSTOMER, {});
    expect(again.statusCode, again.body).toBe(201);
    expect(await beingChanged(id)).toBe(true);
  });

  it('an operator save with a stale If-Match is a conflict; the same save without one is accepted and answers', async () => {
    const id = await operatorQuote();
    const read = (await row(id)).version;
    await asked(id);
    const stale = await revise(id, read);
    expect(stale.statusCode, stale.body).toBe(409);
    expect(codeOf(stale)).toBe(ERROR_CODES.VERSION_CONFLICT);
    expect(await beingChanged(id)).toBe(true);

    const blind = await revise(id);
    expect(blind.statusCode, blind.body).toBe(200);
    expect(await row(id)).toMatchObject({ awaiting: true, change_requested_at: null });
  });

  describe('the order of refusals (FR-065)', () => {
    it('request and accept: one 404 for an unknown, a malformed, an unshared and a foreign id; the own quote answers its 409', async () => {
      const own = await operatorQuote();
      await asked(own);
      const unshared = await operatorQuote(TEST_ORGANIZATION_ID, TEST_CUSTOMER_ID, false);
      const foreign = await operatorQuote(OTHER_TEST_ORGANIZATION_ID, OTHER_TEST_CUSTOMER_ID);

      for (const [action, ownCode] of [
        ['request-change', ERROR_CODES.RFQ_CHANGE_ALREADY_REQUESTED],
        ['accept-revision', ERROR_CODES.RFQ_BEING_CHANGED],
      ] as const) {
        const body = action === 'request-change' ? { expectedRevisionNumber: 1, comment: 'x' } : { expectedRevisionNumber: 1 };
        const replies = await Promise.all(
          [UNKNOWN, 'not-a-uuid', unshared, foreign].map(async (id) => ({ id, res: await inject('POST', `${CQ}/${id}/${action}`, CUSTOMER, body) })),
        );
        for (const { res } of replies) expect(res.statusCode, `${action} ${res.body}`).toBe(404);
        expect(new Set(replies.map(({ id, res }) => normalised(res.body, id))).size, action).toBe(1);
        expect(codeOf(await inject('POST', `${CQ}/${own}/${action}`, CUSTOMER, { ...body, expectedRevisionNumber: await revisionOf(own) }))).toBe(ownCode);
      }
      expect((await row(unshared)).change_request_number).toBe(0);
      expect((await row(foreign)).change_request_number).toBe(0);
    });

    it('a malformed body is refused before the lookup, the same for every id', async () => {
      for (const comment of ['', '   ', 'x'.repeat(2001)]) {
        const res = await inject('POST', `${CQ}/${UNKNOWN}/request-change`, CUSTOMER, { expectedRevisionNumber: 1, comment });
        expect(res.statusCode, res.body).toBe(400);
      }
    });
  });

  it('rfq.change_requested.v1 carries the ids and numbers of the contract and never the comment', async () => {
    const MARKER = 'S225-MARKER-COMMENT';
    const seen: unknown[] = [];
    const off = h.eventBus.on(RFQ_CHANGE_REQUESTED_EVENT as never, (event: unknown) => {
      seen.push(event);
    });
    try {
      const id = await operatorQuote();
      const revision = await revisionOf(id);
      expect((await ask(id, MARKER)).statusCode).toBe(200);
      await expect.poll(() => seen.length).toBe(1);
      expect(seen[0]).toEqual({
        eventId: expect.any(String),
        occurredAt: expect.any(String),
        rfqId: id,
        organizationId: TEST_ORGANIZATION_ID,
        customerAccountId: TEST_CUSTOMER_ID,
        revisionNumber: revision,
        changeRequestNumber: 1,
      });
      expect(JSON.stringify(seen)).not.toContain(MARKER);
      const audit = await sql<Array<{ state: unknown }>>(
        `select "state_after" as "state" from "audit_log_entries" where "object_id" = ? and "action" = 'quote_request.request_change'`,
        [id],
      );
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit)).not.toContain(MARKER);
    } finally {
      (off as unknown as () => void)?.();
    }
  });

  describe('races, each forced in both orders (T017, SC-006)', () => {
    /** Holds `first` after its run, starts `second` until it waits on `lock`, then commits `first`. */
    async function race<A, B>(action: string, first: () => Promise<A>, second: () => Promise<B>, lock: RegExp = WAITS_ON_TRANSITION_LOCK) {
      const hold = held(action);
      const firstReply = first();
      await hold.atEnd;
      const secondReply = second();
      await waitUntilBlocked(h.em(), lock);
      hold.commit();
      return { first: await firstReply, second: await secondReply };
    }
    /** The request's revision read before any hold, so its pre-check passes and only the lock can refuse it. */
    const asking = async (id: string) => {
      const revision = await revisionOf(id);
      return () => ask(id, 'Two deliveries, please', revision);
    };
    const accepting = async (id: string) => {
      const revision = await revisionOf(id);
      return () => accept(id, revision);
    };

    it('request first, accept second: the accept is refused with RFQ_BEING_CHANGED', async () => {
      const id = await operatorQuote();
      const { first, second } = await race('quote_request.request_change', await asking(id), await accepting(id));
      expect(first.statusCode, first.body).toBe(200);
      expect(codeOf(second)).toBe(ERROR_CODES.RFQ_BEING_CHANGED);
      expect((await row(id)).status).toBe('Created from admin');
      expect(await beingChanged(id)).toBe(true);
    });

    it('accept first, request second: the request is refused with RFQ_NO_OFFER_TO_CHANGE; the accepted quote is not being changed', async () => {
      const id = await operatorQuote();
      const { first, second } = await race('quote_request.respond_to_revision', await accepting(id), await asking(id));
      expect(first.statusCode, first.body).toBe(200);
      expect(codeOf(second)).toBe(ERROR_CODES.RFQ_NO_OFFER_TO_CHANGE);
      expect(await row(id)).toMatchObject({ status: 'Approved', change_requested_at: null, change_request_number: 0 });
    });

    it('two requests at once: one is stored, the other told RFQ_CHANGE_ALREADY_REQUESTED', async () => {
      const id = await operatorQuote();
      const { first, second } = await race('quote_request.request_change', await asking(id), await asking(id));
      expect(first.statusCode, first.body).toBe(200);
      expect(codeOf(second)).toBe(ERROR_CODES.RFQ_CHANGE_ALREADY_REQUESTED);
      expect(await row(id)).toMatchObject({ change_request_number: 1 });
      expect(await changeEntries(id)).toBe(1);
    });

    it('request first, revision second: the revision is a conflict and the quote stays being changed', async () => {
      const id = await operatorQuote();
      const { first, second } = await race('quote_request.request_change', await asking(id), () => revise(id));
      expect(first.statusCode, first.body).toBe(200);
      expect(codeOf(second)).toBe(ERROR_CODES.VERSION_CONFLICT);
      expect(await beingChanged(id)).toBe(true);
    });

    it('revision first, request second: the request is refused as revised since read; the new offer awaits', async () => {
      const id = await operatorQuote();
      const { first, second } = await race('quote_request.modify', () => revise(id), await asking(id));
      expect(first.statusCode, first.body).toBe(200);
      expect(codeOf(second)).toBe(ERROR_CODES.VERSION_CONFLICT);
      expect(await row(id)).toMatchObject({ awaiting: true, change_requested_at: null, change_request_number: 0 });
    });

    it('request first, cancel second: the cancel is a conflict; cancel first, request second: RFQ_NO_OFFER_TO_CHANGE', async () => {
      const a = await operatorQuote();
      const one = await race('quote_request.request_change', await asking(a), () => cancel(a));
      expect(one.first.statusCode, one.first.body).toBe(200);
      expect(codeOf(one.second)).toBe(ERROR_CODES.VERSION_CONFLICT);
      expect(await beingChanged(a)).toBe(true);

      const b = await operatorQuote();
      const two = await race('quote_request.cancel', () => cancel(b), await asking(b));
      expect(two.first.statusCode, two.first.body).toBe(200);
      expect(codeOf(two.second)).toBe(ERROR_CODES.RFQ_NO_OFFER_TO_CHANGE);
      expect(await row(b)).toMatchObject({ status: 'Canceled', change_requested_at: null });
    });

    it('request held against the expiry sweep: the sweep skips the row; the sweep first: the request is refused', async () => {
      const a = await operatorQuote();
      await sql(`update "quote_requests" set "expires_at" = null where "id" = ?`, [a]);
      await ageQuoteRequest(h.em(), a, longAgo());
      const hold = held('quote_request.request_change');
      const reply = (await asking(a))();
      await hold.atEnd;
      expect((await expirySweep(3000)).failedCount).toBe(0);
      hold.commit();
      expect((await reply).statusCode).toBe(200);
      expect(await row(a)).toMatchObject({ status: 'Created from admin', change_request_number: 1 });

      const b = await operatorQuote();
      await sql(`update "quote_requests" set "expires_at" = null where "id" = ?`, [b]);
      await ageQuoteRequest(h.em(), b, longAgo());
      const late = await asking(b);
      expect((await expirySweep(3000)).failedCount).toBe(0);
      const refused = await late();
      expect(codeOf(refused)).toBe(ERROR_CODES.RFQ_NO_OFFER_TO_CHANGE);
      expect(await row(b)).toMatchObject({ status: 'Expired', change_request_number: 0 });
    });

    it('request first, closing share second: the quote is superseded; share first: the request answers RFQ_SUPERSEDED', async () => {
      const a = await operatorQuote();
      const derivedA = await derive(a, 'close');
      const one = await race('quote_request.request_change', await asking(a), () => share(derivedA), SHARE_WAITS_ON_ROWS);
      expect(one.first.statusCode, one.first.body).toBe(200);
      expect(one.second.statusCode, one.second.body).toBe(200);
      expect((await row(a)).status).toBe('Superseded');

      const b = await operatorQuote();
      const derivedB = await derive(b, 'close');
      const two = await race('quote_request.share', () => share(derivedB), await asking(b));
      expect(two.first.statusCode, two.first.body).toBe(200);
      expect(codeOf(two.second)).toBe(ERROR_CODES.RFQ_SUPERSEDED);
      expect(await row(b)).toMatchObject({ status: 'Superseded', change_request_number: 0 });
    });
  });
});
