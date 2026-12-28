import { ERROR_CODES } from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';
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

type ChangeState = Pick<QuoteRequest, 'changeRequestedAt' | 'status' | 'awaitingCustomerRevisionAcceptance'>;

/**
 * Why a change may not be requested now (research R-05, point 2), superseded aside: not open, or no
 * offer awaiting an answer, is `RFQ_NO_OFFER_TO_CHANGE`; an unanswered request is
 * `RFQ_CHANGE_ALREADY_REQUESTED`, asked first because it clears the awaiting flag.
 */
export function changeRequestRefusal(quote: ChangeState): HttpError | undefined {
  if (isBeingChanged(quote)) {
    return new HttpError(409, ERROR_CODES.RFQ_CHANGE_ALREADY_REQUESTED, 'A change to this quote is already requested.');
  }
  if ((quote.status !== 'Pending' && quote.status !== 'Created from admin') || !quote.awaitingCustomerRevisionAcceptance) {
    return new HttpError(409, ERROR_CODES.RFQ_NO_OFFER_TO_CHANGE, 'No offer awaits your answer.');
  }
  return undefined;
}

/** A customer's acceptance of a quote being changed (FR-033, OQ-3). */
export function beingChangedRefusal(quote: Pick<QuoteRequest, 'changeRequestedAt' | 'status'>): HttpError | undefined {
  return isBeingChanged(quote)
    ? new HttpError(409, ERROR_CODES.RFQ_BEING_CHANGED, 'The seller is preparing an answer to the requested change.')
    : undefined;
}
