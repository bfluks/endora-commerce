import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@endora-commerce/contracts';
import { resolveTenantContext } from '@endora-commerce/platform/composition';
import { runWithTenantContext, type TenantContext } from '../../../src/tenancy/tenant-context.js';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { holdCommand, waitUntilBlocked, type HeldCommand } from '../../helpers/hold-command.js';
import { TEST_ADMIN_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import type { DeclineReasonService } from '../../../../packages/modules/quote_requests/src/backend/services/decline-reason-service.js';

/**
 * `specs/225-quote-decline-reasons/` T006 (FR-001 – FR-005, FR-060; research R-02, R-03) — the
 * platform-wide list of decline reasons and its five Commands.
 *
 * A file of its own: the list is platform-wide, so a filled list here would make every other
 * suite's declines meet it. Each case starts from an empty list and leaves one.
 *
 * PR 1 ships no write route, so the cases drive the module's service under an administrator's
 * tenant context, as a route would.
 */
describe('quote_requests — decline reasons list', () => {
  let h: BackendServerHandle;
  const helds: HeldCommand[] = [];
  const PLATFORM = { b2b_session: 'stub-admin-session' };

  const ADMIN = { kind: 'admin', adminUserId: TEST_ADMIN_ID } as const;
  const ADMIN_EVERYWHERE: TenantContext = resolveTenantContext(ADMIN, { allowAll: true });
  /** An administrator who reaches no Organization. */
  const ADMIN_NOWHERE: TenantContext = resolveTenantContext(ADMIN, { allowAll: false, allowedOrganizationIds: [] });

  const reasons = (): DeclineReasonService =>
    (h.container.resolve('quoteRequests') as { handle(): { declineReasons: DeclineReasonService } }).handle().declineReasons;
  const as = <T>(context: TenantContext, work: () => Promise<T>): Promise<T> => runWithTenantContext(context, work);
  const admin = <T>(work: () => Promise<T>): Promise<T> => as(ADMIN_EVERYWHERE, work);
  const sql = <T = unknown>(statement: string, params: unknown[] = []): Promise<T> =>
    h.em().fork().getConnection().execute(statement, params) as Promise<T>;
  const codeOf = (error: unknown): string | undefined => (error as { code?: string }).code;
  const refusal = async (work: Promise<unknown>): Promise<{ status: number | undefined; code: string | undefined }> => {
    try {
      await work;
    } catch (error) {
      return { status: (error as { statusCode?: number }).statusCode, code: codeOf(error) };
    }
    throw new Error('expected a refusal');
  };
  const auditCount = async (id: string, action: string) =>
    (await sql<Array<{ n: number }>>(`select count(*)::int as "n" from "audit_log_entries" where "object_id" = ? and "action" = ?`, [id, action]))[0]!.n;

  async function insertQuote(options: { organizationId?: string; status?: string; reasonId: string }): Promise<string> {
    const id = randomUUID();
    await sql(
      `insert into "quote_requests"
         ("id", "organization_id", "customer_account_id", "status", "version", "created_at", "updated_at", "business_id",
          "currency", "decline_reason_id", "created_by_admin_user_id")
       values (?, ?, ?, ?, 1, now(), now(), ?, 'PLN', ?, ?)`,
      [id, options.organizationId ?? TEST_ORGANIZATION_ID, randomUUID(), options.status ?? 'Canceled', `QR-225-${id}`, options.reasonId, randomUUID()],
    );
    return id;
  }

  const setVisibility = async (value: 'everyone' | 'own') => {
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/settings/quote_requests.visibility/value',
      cookies: PLATFORM,
      payload: { scope: 'all', value },
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
  };

  async function emptyList(): Promise<void> {
    await sql(`delete from "quote_requests" where "business_id" like 'QR-225-%'`);
    await sql(`delete from "quote_decline_reasons"`);
  }

  beforeAll(async () => {
    h = await setupBackendServer();
    await emptyList();
  }, 120_000);
  afterEach(async () => {
    for (const held of helds.splice(0)) held.restore();
    await emptyList();
  });
  afterAll(async () => {
    if (h) {
      await setVisibility('everyone');
      await emptyList();
    }
    await teardownBackendServer(h);
  });

  it('derives the code from the default name, suffixes a taken one, keeps it through a rename, and lists in the order of adding', async () => {
    const first = await admin(() => reasons().create({ defaultName: 'Price too high', name: { pl: 'Za wysoka cena' } }, 'pl'));
    expect(first).toMatchObject({ code: 'price_too_high', label: 'Za wysoka cena', archivedAt: null });

    const renamed = await admin(() => reasons().update(first.id, { defaultName: 'Too expensive' }, 'en'));
    expect(renamed).toMatchObject({ code: 'price_too_high', defaultName: 'Too expensive', label: 'Too expensive' });

    // Another reason whose name slugs to the code the first one holds.
    const second = await admin(() => reasons().create({ defaultName: 'Price: too high!' }, 'en'));
    const third = await admin(() => reasons().create({ defaultName: 'Delivery time' }, 'en'));
    expect(second.code).toBe('price_too_high_2');

    const listed = await admin(() => reasons().list('en'));
    expect(listed.map((reason) => reason.code)).toEqual(['price_too_high', 'price_too_high_2', 'delivery_time']);
    expect(third.position).toBeGreaterThan(second.position);
    expect(second.position).toBeGreaterThan(first.position);
  });

  it('refuses a default name another reason holds in another case, and one an archived reason holds', async () => {
    const taken = await admin(() => reasons().create({ defaultName: 'Delivery time' }, 'en'));
    await admin(() => reasons().archive(taken.id, 'en'));

    for (const defaultName of ['DELIVERY TIME', 'delivery time']) {
      expect(await refusal(admin(() => reasons().create({ defaultName }, 'en')))).toEqual({
        status: 409,
        code: ERROR_CODES.RFQ_DECLINE_REASON_NAME_TAKEN,
      });
    }
    const other = await admin(() => reasons().create({ defaultName: 'Other supplier' }, 'en'));
    expect(await refusal(admin(() => reasons().update(other.id, { defaultName: 'Delivery Time' }, 'en')))).toEqual({
      status: 409,
      code: ERROR_CODES.RFQ_DECLINE_REASON_NAME_TAKEN,
    });
    expect(await sql(`select "default_name" from "quote_decline_reasons" order by "position"`)).toEqual([
      { default_name: 'Delivery time' },
      { default_name: 'Other supplier' },
    ]);
  });

  it('two adds of one name at once store one row: the second waits for the list and is told the name is taken', async () => {
    const held = holdCommand(h, 'quote_request.decline_reason.create', { after: true });
    helds.push(held);
    const firstAdd = admin(() => reasons().create({ defaultName: 'Lost to competitor' }, 'en'));
    await held.atEnd;
    const secondAdd = refusal(admin(() => reasons().create({ defaultName: 'Lost to competitor' }, 'en')));
    await waitUntilBlocked(h.em(), /pg_advisory_xact_lock/i);
    held.commit();

    expect((await firstAdd).code).toBe('lost_to_competitor');
    expect(await secondAdd).toEqual({ status: 409, code: ERROR_CODES.RFQ_DECLINE_REASON_NAME_TAKEN });
    expect(await sql(`select "code" from "quote_decline_reasons"`)).toEqual([{ code: 'lost_to_competitor' }]);
  });

  it.each([
    ['a Completed quote', { status: 'Completed' }, ADMIN_EVERYWHERE, 'everyone'],
    ['a quote of an Organization the caller may not reach', { organizationId: randomUUID() }, ADMIN_NOWHERE, 'everyone'],
    ['a quote the visibility setting hides from the caller', {}, ADMIN_EVERYWHERE, 'own'],
  ] as const)('refuses to delete a reason %s names, as in use, never a 500', async (_what, quote, caller, visibility) => {
    const used = await admin(() => reasons().create({ defaultName: 'Used reason' }, 'en'));
    const unused = await admin(() => reasons().create({ defaultName: 'Unused reason' }, 'en'));
    await insertQuote({ ...quote, reasonId: used.id });
    await setVisibility(visibility);
    try {
      expect(await refusal(as(caller, () => reasons().delete(used.id)))).toEqual({
        status: 409,
        code: ERROR_CODES.RFQ_DECLINE_REASON_IN_USE,
      });
      // The control: the same caller deletes the reason nothing names.
      await as(caller, () => reasons().delete(unused.id));
    } finally {
      await setVisibility('everyone');
    }
    expect(await sql(`select "code" from "quote_decline_reasons"`)).toEqual([{ code: 'used_reason' }]);
    expect(await auditCount(used.id, 'quote_request.decline_reason.delete')).toBe(0);
    expect(await auditCount(unused.id, 'quote_request.decline_reason.delete')).toBe(1);
  });

  it('archiving twice writes one audit entry, and restoring brings the reason back to the active list', async () => {
    const reason = await admin(() => reasons().create({ defaultName: 'Project cancelled' }, 'en'));
    await admin(() => reasons().archive(reason.id, 'en'));
    await admin(() => reasons().archive(reason.id, 'en'));
    expect(await auditCount(reason.id, 'quote_request.decline_reason.archive')).toBe(1);
    expect(await admin(() => reasons().listForCustomer('en'))).toEqual([]);

    await admin(() => reasons().restore(reason.id, 'en'));
    expect(await auditCount(reason.id, 'quote_request.decline_reason.restore')).toBe(1);
    expect(await admin(() => reasons().listForCustomer('en'))).toEqual([{ code: 'project_cancelled', name: 'Project cancelled' }]);
  });
});
