import { defineUrlErrors } from '../url-errors';

/**
 * What `/quote-requests/:id?error=<code>` says (issue #745) — the accept,
 * reject, change-request, order and resubmit actions. **A code travels, never a sentence** —
 * see `lib/url-errors.ts`.
 */
export const QUOTE_REQUEST_ERRORS = defineUrlErrors({
  api: {
    RFQ_EXPIRED: 'account.quoteRequest.error.RFQ_EXPIRED',
    RFQ_NOT_QUOTED: 'account.quoteRequest.error.RFQ_NOT_QUOTED',
    // `specs/219-quote-base-document/` (FR-054) — accept, reject and convert on a Superseded quote.
    RFQ_SUPERSEDED: 'account.quoteRequest.error.RFQ_SUPERSEDED',
    QUOTE_INCOMPLETE: 'account.quoteRequest.error.QUOTE_INCOMPLETE',
    QUOTE_AWAITING_SELLER: 'account.quoteRequest.error.QUOTE_AWAITING_SELLER',
    VERSION_CONFLICT: 'account.quoteRequest.error.VERSION_CONFLICT',
    // `specs/225-quote-decline-reasons/` — accept on a quote being changed, the change request's
    // refusals, and the decline's two about its reason (said in the window, named here too).
    RFQ_BEING_CHANGED: 'account.quoteRequest.error.RFQ_BEING_CHANGED',
    RFQ_CHANGE_ALREADY_REQUESTED: 'account.quoteRequest.error.RFQ_CHANGE_ALREADY_REQUESTED',
    RFQ_NO_OFFER_TO_CHANGE: 'account.quoteRequest.error.RFQ_NO_OFFER_TO_CHANGE',
    RFQ_DECLINE_REASON_REQUIRED: 'account.quoteRequest.error.RFQ_DECLINE_REASON_REQUIRED',
    RFQ_DECLINE_REASON_UNAVAILABLE: 'account.quoteRequest.error.RFQ_DECLINE_REASON_UNAVAILABLE',
    QUOTE_VALIDITY_ENDED: 'commerce.error.QUOTE_VALIDITY_ENDED',
    ORGANIZATION_PERMISSION_REQUIRED: 'commerce.error.ORGANIZATION_PERMISSION_REQUIRED',
    SALES_CHANNEL_NOT_PERMITTED: 'auth.login.channelNotPermitted',
    // `specs/199-quote-request-parties/` — the convert refusals (FR-024, fallback B). Only the
    // head-office token of RFQ_PARTY_CHANGE_NOT_ALLOWED is named; its others read as CONVERT_FAILED.
    RFQ_CHANNEL_MISMATCH: 'account.quoteRequest.error.RFQ_CHANNEL_MISMATCH',
    'RFQ_CHANNEL_MISMATCH.unnamed': 'account.quoteRequest.error.RFQ_CHANNEL_MISMATCH.unnamed',
    'RFQ_PARTY_CHANGE_NOT_ALLOWED.head_office_contact': 'account.quoteRequest.error.RFQ_PARTY_CHANGE_NOT_ALLOWED.head_office_contact',
  },
  own: {
    ACCEPT_FAILED: 'account.quoteRequest.acceptFailed',
    REJECT_FAILED: 'account.quoteRequest.rejectFailed',
    CONVERT_FAILED: 'account.quoteRequest.convertFailed',
    RESUBMIT_FAILED: 'account.quoteRequest.resubmitFailed',
    // `specs/199-quote-request-parties/` — the basket exists, its checkout address was not followed.
    CHECKOUT_ADDRESS_REFUSED: 'account.quoteRequest.error.CHECKOUT_ADDRESS_REFUSED',
    FAILED: 'account.quoteRequest.error.FAILED',
  },
  generic: 'FAILED',
});
