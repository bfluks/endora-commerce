import { describe, expect, it } from 'vitest';
import { rfqListStatus } from '../../../../packages/modules/quote_requests/src/admin/lib/list-status';

/**
 * The quote request list shows one status per row. `Created from admin` names who made the quote,
 * which the Origin column now says, so an open quote is named by where it stands instead: not
 * shared yet, or awaiting the customer, or pending the operator's answer. A closed quote keeps its
 * stored status whatever the two flags say.
 */
describe('rfqListStatus — the one status the list shows', () => {
  it.each([
    // status, sharedWithCustomer, awaitingCustomerRevisionAcceptance, expected
    ['Created from admin', false, true, 'unshared'],
    ['Created from admin', true, true, 'awaiting_customer'],
    ['Created from admin', undefined, true, 'awaiting_customer'],
    // Never written by a command today; the status still means the customer has the next move.
    ['Created from admin', true, false, 'awaiting_customer'],
    ['Pending', false, false, 'unshared'],
    ['Pending', false, true, 'unshared'],
    ['Pending', true, true, 'awaiting_customer'],
    ['Pending', true, false, 'Pending'],
    ['Pending', undefined, false, 'Pending'],
    // An operator can cancel a draft nobody was shown: closed wins over not shared.
    ['Canceled', false, false, 'Canceled'],
    ['Approved', true, true, 'Approved'],
    ['Completed', true, false, 'Completed'],
    ['Expired', true, true, 'Expired'],
    ['Superseded', false, false, 'Superseded'],
  ] as const)('%s, shared %s, awaiting customer %s → %s', (status, sharedWithCustomer, awaiting, expected) => {
    expect(
      rfqListStatus({
        status,
        awaitingCustomerRevisionAcceptance: awaiting,
        ...(sharedWithCustomer !== undefined ? { sharedWithCustomer } : {}),
      }),
    ).toBe(expected);
  });
});
