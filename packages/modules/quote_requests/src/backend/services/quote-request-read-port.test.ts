import { describe, expect, it } from 'vitest';
import { QuoteRequest } from '../entities/quote-request.entity.js';
import { QuoteRequestReadService, toQuoteRequestRecord } from './quote-request-read-port.js';

/**
 * `specs/192-quote-request-draft-share/` T006 (research R-3) — the read-port
 * record says whether the customer may see the quote. Operator-side readers
 * (`crm`, `projects`, `organizations`) keep reading unshared quotes; `carts`
 * reads the flag to refuse a customer's conversion of one.
 */
function quote(overrides: Partial<QuoteRequest> = {}): QuoteRequest {
  return Object.assign(new QuoteRequest(), {
    organizationId: '00000000-0000-4000-8000-000000000001',
    customerAccountId: '00000000-0000-4000-8000-000000000002',
    ...overrides,
  });
}

describe('toQuoteRequestRecord — sharing', () => {
  it('a new row is shared by default (every creation path but the operator create)', () => {
    expect(new QuoteRequest().sharedWithCustomer).toBe(true);
    expect(toQuoteRequestRecord(quote()).sharedWithCustomer).toBe(true);
  });

  it('maps an unshared quote as unshared', () => {
    expect(toQuoteRequestRecord(quote({ sharedWithCustomer: false })).sharedWithCustomer).toBe(false);
  });
});

/** `specs/199-quote-request-parties/` T012 (data-model §4) — payer and currency on the record. */
describe('toQuoteRequestRecord — parties and currency', () => {
  it('maps the payer, when it was fixed, and the document currency', () => {
    const fixedAt = new Date('2026-12-02T10:00:00.000Z');
    const record = toQuoteRequestRecord(
      quote({ payerOrganizationId: '00000000-0000-4000-8000-000000000003', payerFixedAt: fixedAt, currency: 'EUR' }),
    );
    expect(record).toMatchObject({
      payerOrganizationId: '00000000-0000-4000-8000-000000000003',
      payerFixedAt: fixedAt,
      currency: 'EUR',
    });
  });

  it('answers null, not absent, for a payer still to be picked and an open payer', () => {
    const record = toQuoteRequestRecord(quote({ currency: 'PLN' }));
    expect(record.payerOrganizationId).toBeNull();
    expect(record.payerFixedAt).toBeNull();
  });
});

/** `specs/219-quote-base-document/` T023 (FR-050) — a *Superseded* quote is closed: never counted open. */
describe('listOpenForOrganizations — Superseded is not open', () => {
  it('asks for the open statuses only, Superseded not among them', async () => {
    const wheres: Array<Record<string, unknown>> = [];
    const em = {
      find: async (_entity: unknown, where: Record<string, unknown>) => {
        wheres.push(where);
        return [];
      },
    };
    // The visibility setting narrows nothing here (`specs/222-quote-request-visibility/`): the subject is the statuses.
    const port = new QuoteRequestReadService((() => em) as never, async (key: string) => key, { current: async () => null, sees: async () => true });
    await port.listOpenForOrganizations(['00000000-0000-4000-8000-000000000001']);
    const statuses = (wheres[0]!['status'] as { $in: string[] }).$in;
    expect(statuses).toEqual(expect.arrayContaining(['Pending', 'Created from admin', 'Approved']));
    expect(statuses).not.toContain('Superseded');
  });
});

/**
 * `specs/225-quote-decline-reasons/` T010 (events-and-ports.md §2, research R-06, DR-18) — who
 * closed a quote: the `canceled_by` column first; for a null, the latest `canceled` entry by the rule
 * of data-model §5. An entry that names nobody records nobody: never `admin`.
 */
describe('canceledBy and declineReason on the record (specs/225-quote-decline-reasons)', () => {
  const REASON_ID = '00000000-0000-4000-8000-000000000225';
  const ADMIN = '00000000-0000-4000-8000-0000000000a1';
  const CUSTOMER = '00000000-0000-4000-8000-0000000000c1';
  type Entry = { payload: Record<string, unknown>; actorAdminUserId?: string | null; actorCustomerAccountId?: string | null };

  async function recordOf(stored: Partial<QuoteRequest>, entries: readonly Entry[]) {
    const id = '00000000-0000-4000-8000-000000000010';
    const row = quote({ id, status: 'Canceled', canceledAt: new Date('2026-12-01T00:00:00Z'), ...stored });
    const em = {
      find: async (entity: { name: string }) => {
        if (entity.name === 'QuoteRequest') return [row];
        if (entity.name === 'QuoteRequestEvent') {
          return entries.map((entry) => ({ quoteRequestId: id, actorAdminUserId: null, actorCustomerAccountId: null, ...entry }));
        }
        if (entity.name === 'QuoteDeclineReason') {
          return [{ id: REASON_ID, code: 'price_too_high', defaultName: 'Price too high', name: { pl: 'Za wysoka cena' } }];
        }
        return [];
      },
    };
    const port = new QuoteRequestReadService((() => em) as never, async (key: string) => key, { current: async () => null, sees: async () => true });
    return (await port.findByIds([id]))[0]!;
  }

  it.each([
    ['the column, whatever the entry says', { canceledBy: 'customer' }, [{ payload: { canceledBy: 'admin' } }], 'customer'],
    ["the entry's own canceledBy", {}, [{ payload: { canceledBy: 'admin' } }], 'admin'],
    ['a customer actor', {}, [{ payload: {}, actorCustomerAccountId: CUSTOMER }], 'customer'],
    ['an administrator actor', {}, [{ payload: { canceledBy: 'system' }, actorAdminUserId: ADMIN }], 'admin'],
    ['an entry that names nobody', {}, [{ payload: { reason: null } }], null],
    ['the latest of two entries, which names nobody', {}, [{ payload: { canceledBy: 'admin' } }, { payload: {} }], null],
    ['no entry at all', {}, [], null],
  ] as const)('%s', async (_what, stored, entries, expected) => {
    expect((await recordOf(stored as Partial<QuoteRequest>, entries)).canceledBy).toBe(expected);
  });

  it('names the reason of a cancelled quote with every name, and none once an order completed it', async () => {
    expect((await recordOf({ declineReasonId: REASON_ID }, [])).declineReason).toEqual({
      code: 'price_too_high',
      defaultName: 'Price too high',
      name: { pl: 'Za wysoka cena' },
    });
    expect((await recordOf({ declineReasonId: null }, [])).declineReason).toBeNull();
    expect((await recordOf({ status: 'Completed', declineReasonId: REASON_ID }, [])).declineReason).toBeNull();
  });
});

/** `specs/225-quote-decline-reasons/` — `findById` on the caller's transaction, for a caller holding a row lock. */
describe('findById — options.em', () => {
  const ID = '00000000-0000-4000-8000-000000000225';
  const entityManager = (name: string, reads: string[]) => ({
    findOne: async () => {
      reads.push(name);
      return quote({ id: ID });
    },
  });
  const visibility = { current: async () => null, sees: async () => true };

  it('reads on the caller’s entity manager and opens none of its own', async () => {
    const reads: string[] = [];
    const port = new QuoteRequestReadService(
      () => entityManager('own', reads) as never,
      async (key: string) => key,
      visibility,
    );
    await expect(port.findById(ID, { em: entityManager('caller', reads) })).resolves.toMatchObject({ id: ID });
    expect(reads).toEqual(['caller']);
  });

  it('without it, reads on its own', async () => {
    const reads: string[] = [];
    const port = new QuoteRequestReadService(() => entityManager('own', reads) as never, async (key: string) => key, visibility);
    await expect(port.findById(ID)).resolves.toMatchObject({ id: ID });
    expect(reads).toEqual(['own']);
  });
});
