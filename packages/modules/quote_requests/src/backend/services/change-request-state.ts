import type { QuoteRequest } from '../entities/quote-request.entity.js';

/**
 * `specs/225-quote-decline-reasons/` (data-model §2, research R-04) — the one definition of a quote
 * *being changed*: a change request the seller has not answered, on an open quote. A closed or
 * accepted quote never reads as being changed, whatever `change_requested_at` still holds. Every
 * reader — replies, the read port, the Commands, filters and the migration's index — uses these two.
 */
const OPEN_STATUSES = `('Pending', 'Created from admin')`;

export function isBeingChanged(quote: Pick<QuoteRequest, 'changeRequestedAt' | 'status'>): boolean {
  return quote.changeRequestedAt != null && (quote.status === 'Pending' || quote.status === 'Created from admin');
}

/**
 * The same as SQL over `quote_requests`, its columns qualified by `alias` when one is given. Without
 * an alias it is the predicate of `quote_requests_being_changed_idx`, which a query must repeat to
 * use the index.
 */
export function beingChangedSql(alias?: string): string {
  const column = (name: string) => (alias ? `"${alias}"."${name}"` : `"${name}"`);
  return `${column('change_requested_at')} is not null and ${column('status')} in ${OPEN_STATUSES}`;
}
