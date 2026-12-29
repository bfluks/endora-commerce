import { describe, expect, it } from 'vitest';
import {
  computeProjectValue,
  type ComputedProjectValue,
  type ValueInput,
  type ValueOrder,
  type ValueQuote,
} from './computed-value.js';

/**
 * A Project's computed value (`specs/223-project-value-and-parties/` FR-001 –
 * FR-009, FR-007a, research R-5): one table over the rule. Each row is a set of
 * linked records and what the rule makes of it; the service only reads the
 * records and stores the answer.
 */

const ORG = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ORG = '00000000-0000-4000-8000-0000000000b2';

function order(id: string, over: Partial<ValueOrder> = {}): ValueOrder {
  return {
    kind: 'order',
    id,
    number: id.toUpperCase(),
    organizationId: ORG,
    linkOrganizationId: ORG,
    status: 'new',
    subtotal: '100.00',
    currency: 'PLN',
    placedAt: new Date('2026-12-01T10:00:00Z'),
    ...over,
  };
}

function quote(id: string, over: Partial<ValueQuote> = {}): ValueQuote {
  return {
    kind: 'quote_request',
    id,
    number: id.toUpperCase(),
    organizationId: ORG,
    linkOrganizationId: ORG,
    status: 'Pending',
    createdAt: new Date('2026-12-01T10:00:00Z'),
    amount: { amount: '50.00', currency: 'EUR', agreement: 'agreed' },
    ...over,
  };
}

const at = (iso: string) => new Date(iso);
const none = { source: null, amount: null, currency: null, agreement: null, quoteRequestId: null };

interface Row {
  name: string;
  input: ValueInput;
  expected: Partial<ComputedProjectValue>;
}

const rows: Row[] = [
  // FR-001: orders win over quotes, and the two are never added together.
  {
    name: 'counting orders are summed and the quotes are not added',
    input: { records: [order('o1', { subtotal: '100.10' }), order('o2', { subtotal: '0.20' }), quote('q1')] },
    expected: { source: 'orders', amount: '100.30', currency: 'PLN', agreement: null, quoteRequestId: null },
  },
  {
    name: 'without an order the latest quote is the value',
    input: { records: [quote('q1')] },
    expected: { source: 'quote', amount: '50.00', currency: 'EUR', agreement: 'agreed', quoteRequestId: 'q1' },
  },
  { name: 'nothing linked is no value', input: { records: [] }, expected: none },
  // FR-007: a cancelled order does not count; with only those, the quotes value the project.
  {
    name: 'a cancelled order does not count',
    input: { records: [order('o1', { subtotal: '10.00' }), order('o2', { status: 'cancelled', subtotal: '99.00' })] },
    expected: { source: 'orders', amount: '10.00' },
  },
  {
    name: 'no counting order: the quote values the project',
    input: { records: [order('o1', { status: 'cancelled' }), quote('q1')] },
    expected: { source: 'quote', amount: '50.00', quoteRequestId: 'q1' },
  },
  {
    name: 'an order in a status of the operator\'s own counts',
    input: { records: [order('o1', { status: 'custom_waiting_for_crane' })] },
    expected: { source: 'orders', amount: '100.00' },
  },
  // FR-005: the latest quote neither Canceled, Expired nor Superseded; else the latest whatever its status.
  {
    name: 'the latest quote that is neither canceled, expired nor superseded',
    input: {
      records: [
        quote('q-old', { createdAt: at('2026-11-01T00:00:00Z'), amount: { amount: '10.00', currency: 'EUR', agreement: 'agreed' } }),
        quote('q-canceled', { status: 'Canceled', createdAt: at('2026-12-02T00:00:00Z') }),
        quote('q-expired', { status: 'Expired', createdAt: at('2026-12-03T00:00:00Z') }),
        quote('q-superseded', { status: 'Superseded', createdAt: at('2026-12-04T00:00:00Z') }),
      ],
    },
    expected: { source: 'quote', amount: '10.00', quoteRequestId: 'q-old' },
  },
  {
    // The quote that superseded it is not linked to the project: the newest linked one has still ended.
    name: 'the newest quote superseded by one the project does not link: the older open one counts',
    input: {
      records: [
        quote('q-open', { createdAt: at('2026-11-01T00:00:00Z'), amount: { amount: '10.00', currency: 'EUR', agreement: 'agreed' } }),
        quote('q-superseded', { status: 'Superseded', createdAt: at('2026-12-02T00:00:00Z'), amount: { amount: '20.00', currency: 'EUR', agreement: 'agreed' } }),
      ],
    },
    expected: { source: 'quote', amount: '10.00', quoteRequestId: 'q-open' },
  },
  {
    name: 'an older superseded quote beside a newer canceled one: every quote ended, the newest counts',
    input: {
      records: [
        quote('q-superseded', { status: 'Superseded', createdAt: at('2026-12-02T00:00:00Z'), amount: { amount: '20.00', currency: 'EUR', agreement: 'agreed' } }),
        quote('q-canceled', { status: 'Canceled', createdAt: at('2026-12-03T00:00:00Z'), amount: { amount: '30.00', currency: 'EUR', agreement: 'none' } }),
      ],
    },
    expected: { source: 'quote', amount: '30.00', quoteRequestId: 'q-canceled' },
  },
  {
    name: 'every quote ended: the latest of them counts',
    input: {
      records: [
        quote('q-canceled', { status: 'Canceled', createdAt: at('2026-12-02T00:00:00Z'), amount: { amount: '20.00', currency: 'EUR', agreement: 'none' } }),
        quote('q-expired', { status: 'Expired', createdAt: at('2026-12-03T00:00:00Z'), amount: { amount: '30.00', currency: 'USD', agreement: 'partial' } }),
      ],
    },
    expected: { source: 'quote', amount: '30.00', currency: 'USD', agreement: 'partial', quoteRequestId: 'q-expired' },
  },
  // FR-006: a quote without an amount is passed over as if it were not linked.
  {
    name: 'a quote without a price is passed over',
    input: {
      records: [
        quote('q-priced', { createdAt: at('2026-11-01T00:00:00Z') }),
        quote('q-unpriced', { createdAt: at('2026-12-05T00:00:00Z'), amount: { amount: null, currency: null, agreement: 'none' } }),
      ],
    },
    expected: { source: 'quote', amount: '50.00', quoteRequestId: 'q-priced' },
  },
  {
    name: 'only quotes without a price is no value',
    input: { records: [quote('q1', { amount: { amount: null, currency: 'EUR', agreement: 'none' } })] },
    expected: none,
  },
  {
    name: 'a quote its owner published no amount for at all is passed over',
    input: { records: [quote('q1', { amount: null })] },
    expected: none,
  },
  // FR-009: one currency — the earliest placed counting order's; others are left out and named.
  {
    name: 'an order in another currency is left out and named',
    input: {
      records: [
        order('o-late', { placedAt: at('2026-12-03T00:00:00Z'), currency: 'EUR', subtotal: '7.00' }),
        order('o-early', { placedAt: at('2026-12-01T00:00:00Z'), currency: 'PLN', subtotal: '5.00' }),
        order('o-pln', { placedAt: at('2026-12-04T00:00:00Z'), currency: 'PLN', subtotal: '1.00' }),
      ],
    },
    expected: {
      source: 'orders',
      amount: '6.00',
      currency: 'PLN',
      leftOut: [{ kind: 'order', recordId: 'o-late', number: 'O-LATE', amount: '7.00', currency: 'EUR', reason: 'currency' }],
    },
  },
  // Same moment: the lower number is earlier, compared as a person reads it (9 before 10); then the id.
  {
    name: 'two orders placed at one moment: number 9 is earlier than number 10',
    input: {
      records: [
        order('o10', { number: 'ZAM/10', currency: 'EUR', subtotal: '2.00' }),
        order('o9', { number: 'ZAM/9', currency: 'PLN', subtotal: '3.00' }),
      ],
    },
    expected: { source: 'orders', amount: '3.00', currency: 'PLN' },
  },
  {
    name: 'two quotes created at one moment: number 10 is the later one',
    input: {
      records: [
        quote('q10', { number: 'RFQ-10', amount: { amount: '10.00', currency: 'EUR', agreement: 'agreed' } }),
        quote('q9', { number: 'RFQ-9', amount: { amount: '9.00', currency: 'EUR', agreement: 'agreed' } }),
      ],
    },
    expected: { source: 'quote', amount: '10.00', quoteRequestId: 'q10' },
  },
  {
    name: 'equal moment and equal number: the id decides, the same way every time',
    input: {
      records: [
        quote('qb', { number: 'RFQ-1', amount: { amount: '2.00', currency: 'EUR', agreement: 'agreed' } }),
        quote('qa', { number: 'RFQ-1', amount: { amount: '1.00', currency: 'EUR', agreement: 'agreed' } }),
      ],
    },
    expected: { source: 'quote', amount: '2.00', quoteRequestId: 'qb' },
  },
  // FR-002: an opportunity never counts.
  {
    name: 'an opportunity is ignored',
    input: { records: [{ kind: 'opportunity', id: 'op1' }] },
    expected: none,
  },
  {
    name: 'an opportunity beside a quote changes nothing',
    input: { records: [{ kind: 'opportunity', id: 'op1' }, quote('q1')] },
    expected: { source: 'quote', amount: '50.00' },
  },
  // Exact cents: no floating point.
  {
    name: 'cents add exactly',
    input: {
      records: [
        order('o1', { subtotal: '0.10' }),
        order('o2', { subtotal: '0.20' }),
        order('o3', { subtotal: '9999999999999999.99' }),
      ],
    },
    expected: { amount: '10000000000000000.29' },
  },
  // FR-007a: a record whose Organization is not the link's does not count, for orders and quotes alike.
  {
    name: 'an order whose Organization is not the link\'s does not count, and is named',
    input: { records: [order('o1', { organizationId: OTHER_ORG }), quote('q1')] },
    expected: {
      source: 'quote',
      amount: '50.00',
      leftOut: [{ kind: 'order', recordId: 'o1', number: 'O1', amount: '100.00', currency: 'PLN', reason: 'organization_changed' }],
    },
  },
  {
    name: 'a quote whose Organization is not the link\'s does not count, even if it is another of the project',
    input: {
      records: [
        quote('q-moved', { organizationId: OTHER_ORG, createdAt: at('2026-12-05T00:00:00Z') }),
        quote('q-kept', { createdAt: at('2026-11-01T00:00:00Z'), amount: { amount: '1.00', currency: 'EUR', agreement: 'agreed' } }),
      ],
    },
    expected: {
      source: 'quote',
      amount: '1.00',
      quoteRequestId: 'q-kept',
      leftOut: [{ kind: 'quote_request', recordId: 'q-moved', number: 'Q-MOVED', amount: '50.00', currency: 'EUR', reason: 'organization_changed' }],
    },
  },
  {
    name: 'an order moved to another Organization of the project does not count either',
    input: { records: [order('o1', { organizationId: OTHER_ORG })] },
    expected: { ...none, leftOut: [{ kind: 'order', recordId: 'o1', number: 'O1', amount: '100.00', currency: 'PLN', reason: 'organization_changed' }] },
  },
  {
    name: 'while the record\'s Organization is being merged, the record still counts',
    input: { mergingOrganizationIds: [OTHER_ORG], records: [order('o1', { organizationId: OTHER_ORG })] },
    expected: { source: 'orders', amount: '100.00', leftOut: [] },
  },
  {
    name: 'while the link\'s Organization is being merged, the quote still counts',
    input: { mergingOrganizationIds: [ORG], records: [quote('q1', { organizationId: OTHER_ORG })] },
    expected: { source: 'quote', amount: '50.00', quoteRequestId: 'q1', leftOut: [] },
  },
  // Quote Requests off: no counting order, quotes linked and unreadable — the awaiting state (research R-4).
  {
    name: 'quotes linked while their owner is off: awaiting, from a quote without an amount',
    input: { records: [{ kind: 'quote_request_unavailable', id: 'q1' }] },
    expected: { source: 'quote', amount: null, currency: null, agreement: null, quoteRequestId: null },
  },
  {
    name: 'quotes linked while their owner is off do not matter when an order counts',
    input: { records: [order('o1'), { kind: 'quote_request_unavailable', id: 'q1' }] },
    expected: { source: 'orders', amount: '100.00' },
  },
];

describe('computeProjectValue', () => {
  it.each(rows)('$name', ({ input, expected }) => {
    expect(computeProjectValue(input)).toMatchObject(expected);
  });

  it('names what counts and at which net amount', () => {
    const value = computeProjectValue({
      records: [order('o1', { subtotal: '3.00' }), order('o2', { subtotal: '4.00', status: 'cancelled' }), quote('q1')],
    });
    expect(value.counted).toEqual([{ kind: 'order', recordId: 'o1', amount: '3.00', currency: 'PLN' }]);
    expect(computeProjectValue({ records: [quote('q1')] }).counted).toEqual([
      { kind: 'quote_request', recordId: 'q1', amount: '50.00', currency: 'EUR' },
    ]);
  });

  it('refuses an amount that is not a decimal of at most two places', () => {
    expect(() => computeProjectValue({ records: [order('o1', { subtotal: '1.234' })] })).toThrow(/o1/);
  });
});
