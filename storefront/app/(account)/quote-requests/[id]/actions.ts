'use server';

import { ERROR_CODES, type QuoteDeclineReasonRef } from '@endora-commerce/contracts';
import { listDeclineReasons, rejectRevision, requestRfqChange } from '../../../../lib/api/rfq';
import { StorefrontApiError } from '../../../../lib/api/client';
import { getSessionCookie } from '../../../../lib/session';
import { getServerContext } from '../../../../lib/server-context';
import { localeRedirect } from '../../../../lib/i18n/navigation';
import { QUOTE_REQUEST_ERRORS } from '../../../../lib/quote-requests/quote-request-errors';
import type { RfqRejectInput, RfqRejectRefusal } from '../../../../components/rfq/RfqRejectDialog';
import type { RfqChangeRequestInput, RfqChangeRequestRefusal } from '../../../../components/rfq/RfqChangeRequestDialog';

/**
 * `specs/225-quote-decline-reasons/` — the two answer windows of the buyer's quote page. A success
 * redirects back to the page, which then shows the new state. A refusal the window can act on is
 * answered to it, which stays open with what was typed; a refusal about the quote's state redirects
 * with its code (`?error=`, issue #745), because the page on screen is out of date.
 */

function refusalCode(err: unknown): string | null {
  return err instanceof StorefrontApiError ? err.code : null;
}

/** The active reasons for the decline window; `null` when they cannot be read. */
export async function loadDeclineReasonsAction(): Promise<QuoteDeclineReasonRef[] | null> {
  const session = await getSessionCookie();
  if (!session) return null;
  const { locale } = await getServerContext();
  try {
    return await listDeclineReasons(session, { locale });
  } catch {
    return null;
  }
}

export async function rejectQuoteAction(input: RfqRejectInput): Promise<{ refusal: RfqRejectRefusal } | void> {
  const session = await getSessionCookie();
  if (!session) return await localeRedirect('/login');
  const comment = input.comment.trim();
  try {
    await rejectRevision(session, input.rfqId, input.expectedRevisionNumber, comment || undefined, input.reasonCode);
  } catch (err) {
    const code = refusalCode(err);
    if (code === ERROR_CODES.RFQ_DECLINE_REASON_REQUIRED) return { refusal: 'reasonRequired' };
    if (code === ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE) return { refusal: 'reasonUnavailable' };
    if (code !== null && QUOTE_REQUEST_ERRORS.isCode(code)) {
      return await localeRedirect(`/quote-requests/${input.rfqId}?error=${QUOTE_REQUEST_ERRORS.failureCode(err, 'REJECT_FAILED')}`);
    }
    console.error('[quote-requests] reject failed', err);
    return { refusal: 'failed' };
  }
  // Outside the `try`: `redirect` throws by design.
  return await localeRedirect(`/quote-requests/${input.rfqId}`);
}

export async function requestQuoteChangeAction(input: RfqChangeRequestInput): Promise<{ refusal: RfqChangeRequestRefusal } | void> {
  const session = await getSessionCookie();
  if (!session) return await localeRedirect('/login');
  try {
    await requestRfqChange(session, input.rfqId, input.expectedRevisionNumber, input.comment.trim());
  } catch (err) {
    const code = refusalCode(err);
    if (code === ERROR_CODES.RATE_LIMITED) return { refusal: 'rateLimited' };
    if (code !== null && QUOTE_REQUEST_ERRORS.isCode(code)) {
      return await localeRedirect(`/quote-requests/${input.rfqId}?error=${QUOTE_REQUEST_ERRORS.failureCode(err, 'FAILED')}`);
    }
    console.error('[quote-requests] change request failed', err);
    return { refusal: 'failed' };
  }
  return await localeRedirect(`/quote-requests/${input.rfqId}`);
}
