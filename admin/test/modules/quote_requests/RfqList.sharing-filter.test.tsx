import { beforeEach, describe, expect, it, vi } from 'vitest';
import { within } from '@testing-library/react';
import { installOffsetParentShim } from '../../helpers/layout-shim';
import { CORE, OWN, renderRfqList, row, rowOf, stubListApi, view } from './rfq-list-fixtures';

/**
 * `specs/192-quote-request-draft-share/` T038 (US1; FR-009) — the quote request list says which
 * quotes the customer cannot see yet. The sharing filter itself is table-driven with the origin
 * filter in `RfqList.choice-filters.test.tsx`.
 */

vi.mock('@endora-commerce/admin-kit/lib', async (importOriginal) =>
  (await import('./rfq-list-api')).mockKitLib(await importOriginal<object>()),
);

installOffsetParentShim();

const { RfqList } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqList');

const operatorQuote = (n: number, sharedWithCustomer?: boolean) =>
  row(n, {
    status: 'Created from admin',
    awaitingCustomerRevisionAcceptance: true,
    ...(sharedWithCustomer !== undefined ? { sharedWithCustomer } : {}),
  });

const PLAIN_VIEW = view('22222222-2222-4222-8222-222222222222', 'Plain', { filters: { scope: 'all' } });

beforeEach(() => {
  stubListApi({ rows: [operatorQuote(3, false), operatorQuote(2, true), operatorQuote(1)], views: [PLAIN_VIEW] });
});

describe('RfqList — draft or shared (specs/192-quote-request-draft-share/, FR-009)', () => {
  it('marks the quotes the customer cannot see yet, and only those', async () => {
    await renderRfqList(RfqList, { firstRow: 'RFQ-3', firstView: PLAIN_VIEW.name });
    expect(within(rowOf('RFQ-3')).getByText(OWN['share.badge.unshared']!)).toBeInTheDocument();
    // Not awaiting a customer who cannot see it.
    expect(within(rowOf('RFQ-3')).queryByText(CORE['rfq.list.badge.awaitingCustomer']!)).toBeNull();
    expect(within(rowOf('RFQ-2')).queryByText(OWN['share.badge.unshared']!)).toBeNull();
    // A row without the key (a reply that predates the feature) is shared.
    expect(within(rowOf('RFQ-1')).queryByText(OWN['share.badge.unshared']!)).toBeNull();
  });
});

describe('RfqList — being changed (specs/225-quote-decline-reasons/, T025)', () => {
  it('marks a quote whose customer asked for a change, in words, and only that one', async () => {
    stubListApi({
      rows: [
        operatorQuote(3, false),
        { ...operatorQuote(2, true), awaitingCustomerRevisionAcceptance: false, beingChanged: true },
        { ...operatorQuote(1, true), beingChanged: false },
      ],
      views: [PLAIN_VIEW],
    });
    await renderRfqList(RfqList, { firstRow: 'RFQ-3', firstView: PLAIN_VIEW.name });
    expect(within(rowOf('RFQ-2')).getByText(OWN['list.badge.beingChanged']!)).toBeInTheDocument();
    expect(within(rowOf('RFQ-2')).queryByText(CORE['rfq.list.badge.awaitingCustomer']!)).toBeNull();
    expect(within(rowOf('RFQ-1')).queryByText(OWN['list.badge.beingChanged']!)).toBeNull();
    expect(within(rowOf('RFQ-1')).getByText(CORE['rfq.list.badge.awaitingCustomer']!)).toBeInTheDocument();
  });
});

