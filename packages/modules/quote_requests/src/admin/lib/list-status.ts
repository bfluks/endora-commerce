import type { QuoteRequestListStatus, RfqStatus } from '@endora-commerce/contracts';

/** What {@link rfqListStatus} reads of a list row. */
export interface RfqListStatusFacts {
  status: RfqStatus;
  awaitingCustomerRevisionAcceptance: boolean;
  /** `specs/192-quote-request-draft-share/` — absent on a reply that predates it, which is shared. */
  sharedWithCustomer?: boolean;
}

/**
 * The one status the list shows, never two badges. `Created from admin` says who made the quote,
 * which the Origin column says now, so an open quote is named by where it stands: *Not shared* while
 * the customer cannot see it, *Awaiting customer* while the customer has the next move — every shared
 * `Created from admin` quote, whose customer must accept or reject it — and otherwise *Pending*.
 * A closed quote shows its stored status, whatever the two flags say.
 *
 * The status filter is the same rule as a query condition, `quoteListStatusWhere` in
 * `src/backend/services/list-status-where.ts`: a change to one is a change to both.
 */
export function rfqListStatus(row: RfqListStatusFacts): QuoteRequestListStatus {
  if (row.status !== 'Created from admin' && row.status !== 'Pending') return row.status;
  if (row.sharedWithCustomer === false) return 'unshared';
  if (row.status === 'Created from admin' || row.awaitingCustomerRevisionAcceptance) return 'awaiting_customer';
  return 'Pending';
}
