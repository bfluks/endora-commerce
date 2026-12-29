'use server';

import {
  ERROR_CODES,
  rejectRevisionSchema,
  requestQuoteChangeSchema,
  type QuoteDeclineReasonRef,
  type RejectRevisionRequest,
  type RequestQuoteChange,
} from '@endora-commerce/contracts';
import { listDeclineReasons, rejectRevision, requestRfqChange } from '../../../../lib/api/rfq';
import { StorefrontApiError } from '../../../../lib/api/client';
import { getSessionCookie, setQuoteAnswerFlash } from '../../../../lib/session';
import { isRecordId } from '../../../../lib/record-id';
import { getServerContext } from '../../../../lib/server-context';
import { localeRedirect } from '../../../../lib/i18n/navigation';
import { QUOTE_REQUEST_ERRORS } from '../../../../lib/quote-requests/quote-request-errors';
import type { RfqRejectInput, RfqRejectRefusal } from '../../../../components/rfq/RfqRejectDialog';
import type { RfqChangeRequestInput, RfqChangeRequestRefusal } from '../../../../components/rfq/RfqChangeRequestDialog';
import type { RfqRejectFormState } from '../../../../components/rfq/RfqRejectWithoutScript';

/**
 * `specs/225-quote-decline-reasons/` — the two answer windows of the buyer's quote page. A success
 * redirects back to the page, which then shows the new state. A refusal the window can act on is
 * answered to it, which stays open with what was typed; a refusal about the quote's state redirects
 * with its code (`?error=`, issue #745), because the page on screen is out of date. An ended session
 * is answered to the window too, so that what was typed survives signing in again.
 */

function refusalCode(err: unknown): string | null {
  return err instanceof StorefrontApiError ? err.code : null;
}

/** The API no longer knows the session: signing in again, not trying again, is what helps. */
function sessionEnded(err: unknown): boolean {
  return err instanceof StorefrontApiError && err.status === 401;
}

/**
 * A server action is a public endpoint: whatever arrives is checked here, the quote's id before it
 * becomes part of the API's path.
 */
function rejectRequest(input: unknown): { rfqId: string; body: RejectRevisionRequest } | null {
  if (typeof input !== 'object' || input === null) return null;
  const { rfqId, expectedRevisionNumber, reasonCode, comment } = input as Record<string, unknown>;
  if (typeof rfqId !== 'string' || !isRecordId(rfqId) || typeof comment !== 'string') return null;
  const body = rejectRevisionSchema.safeParse({
    expectedRevisionNumber,
    ...(comment.trim() !== '' ? { reason: comment.trim() } : {}),
    ...(reasonCode !== undefined ? { reasonCode } : {}),
  });
  return body.success ? { rfqId, body: body.data } : null;
}

function changeRequest(input: unknown): { rfqId: string; body: RequestQuoteChange } | null {
  if (typeof input !== 'object' || input === null) return null;
  const { rfqId, expectedRevisionNumber, comment } = input as Record<string, unknown>;
  if (typeof rfqId !== 'string' || !isRecordId(rfqId)) return null;
  const body = requestQuoteChangeSchema.safeParse({ expectedRevisionNumber, comment });
  return body.success ? { rfqId, body: body.data } : null;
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
  const request = rejectRequest(input);
  if (request === null) return { refusal: 'failed' };
  const { rfqId, body } = request;
  const session = await getSessionCookie();
  if (!session) return { refusal: 'signedOut' };
  try {
    await rejectRevision(session, rfqId, body.expectedRevisionNumber, body.reason, body.reasonCode);
  } catch (err) {
    const code = refusalCode(err);
    if (sessionEnded(err)) return { refusal: 'signedOut' };
    if (code === ERROR_CODES.RFQ_DECLINE_REASON_REQUIRED) return { refusal: 'reasonRequired' };
    if (code === ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE) return { refusal: 'reasonUnavailable' };
    if (code !== null && QUOTE_REQUEST_ERRORS.isCode(code)) {
      return await localeRedirect(`/quote-requests/${rfqId}?error=${QUOTE_REQUEST_ERRORS.failureCode(err, 'REJECT_FAILED')}`);
    }
    console.error('[quote-requests] reject failed', err);
    return { refusal: 'failed' };
  }
  await setQuoteAnswerFlash('rejected', rfqId);
  // Outside the `try`: `redirect` throws by design.
  return await localeRedirect(`/quote-requests/${rfqId}`);
}

export async function requestQuoteChangeAction(input: RfqChangeRequestInput): Promise<{ refusal: RfqChangeRequestRefusal } | void> {
  const request = changeRequest(input);
  if (request === null) return { refusal: 'failed' };
  const { rfqId, body } = request;
  const session = await getSessionCookie();
  if (!session) return { refusal: 'signedOut' };
  try {
    await requestRfqChange(session, rfqId, body.expectedRevisionNumber, body.comment);
  } catch (err) {
    const code = refusalCode(err);
    if (sessionEnded(err)) return { refusal: 'signedOut' };
    if (code === ERROR_CODES.RATE_LIMITED) return { refusal: 'rateLimited' };
    if (code !== null && QUOTE_REQUEST_ERRORS.isCode(code)) {
      return await localeRedirect(`/quote-requests/${rfqId}?error=${QUOTE_REQUEST_ERRORS.failureCode(err, 'FAILED')}`);
    }
    console.error('[quote-requests] change request failed', err);
    return { refusal: 'failed' };
  }
  await setQuoteAnswerFlash('change-requested', rfqId);
  return await localeRedirect(`/quote-requests/${rfqId}`);
}

/**
 * *Reject* without JavaScript (`RfqRejectWithoutScript`): the same decline. A refusal the buyer can
 * act on is answered with what was sent, for the page to show again; a success, or a refusal about
 * the quote's state, redirects as the window's does. An ended session leads through sign-in back to
 * the quote: the account layout redirects before the page could show anything.
 */
export async function rejectQuoteFormAction(_previous: RfqRejectFormState, formData: FormData): Promise<RfqRejectFormState> {
  const field = (name: string): string | undefined => {
    const value = formData.get(name);
    return typeof value === 'string' ? value : undefined;
  };
  const rfqId = field('rfqId') ?? '';
  const reasonCode = field('reasonCode');
  // A textarea posts each line break as CR LF; the field's own limit counted it as one character.
  const comment = (field('comment') ?? '').replace(/\r\n?/g, '\n');
  const answer = await rejectQuoteAction({
    rfqId,
    expectedRevisionNumber: Number(field('expectedRevisionNumber')),
    ...(reasonCode ? { reasonCode } : {}),
    comment,
  });
  if (!answer) return { refusal: null };
  if (!isRecordId(rfqId)) return await localeRedirect('/quote-requests');
  if (answer.refusal === 'signedOut') return await localeRedirect(`/session-expired?next=/quote-requests/${rfqId}`);
  const kept = answer.refusal === 'reasonUnavailable' ? null : (reasonCode ?? null);
  return { refusal: answer.refusal, reasonCode: kept, comment };
}
