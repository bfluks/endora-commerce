import type { QuoteRequestListStatusFilter } from '@endora-commerce/contracts';

/**
 * The rule of the Admin UI's `rfqListStatus` (`src/admin/lib/list-status.ts`) as a condition: the
 * quotes a row of the admin list shows under one of `names` (issue #3659). The two must agree on
 * every quote; `backend/test/contract/quote_requests/admin-list-paging.test.ts` and
 * `admin/test/modules/quote_requests/rfq-list-status.test.ts` hold them to the same table.
 */
export function quoteListStatusWhere(names: readonly QuoteRequestListStatusFilter[]): Record<string, unknown> {
  return { $or: names.map(whereOf) };
}

function whereOf(name: QuoteRequestListStatusFilter): Record<string, unknown> {
  switch (name) {
    case 'unshared':
      return { status: { $in: ['Created from admin', 'Pending'] }, sharedWithCustomer: false };
    case 'awaiting_customer':
      return {
        sharedWithCustomer: true,
        $or: [{ status: 'Created from admin' }, { status: 'Pending', awaitingCustomerRevisionAcceptance: true }],
      };
    case 'Pending':
      return { status: 'Pending', sharedWithCustomer: true, awaitingCustomerRevisionAcceptance: false };
    default:
      // A closed status, or the stored `Created from admin` of an older address or saved view.
      return { status: name };
  }
}
