'use client';

import { useActionState, type ReactNode } from 'react';
import { rejectRevisionSchema, type QuoteDeclineReasonRef } from '@endora-commerce/contracts';
import type { MessageKey } from '../../lib/i18n/messages';
import { useTranslator } from '../../lib/i18n/translation-overrides';
import type { RfqRejectRefusal } from './RfqRejectDialog';

/** An ended session never comes back to the form: the action redirects to sign-in. */
type RfqRejectFormRefusal = Exclude<RfqRejectRefusal, 'signedOut'>;

/**
 * `specs/225-quote-decline-reasons/` — *Reject* where JavaScript does not run and its window cannot
 * open: the same fields in a disclosure, shown by the `scripting` media feature only. A refusal the
 * buyer can act on comes back through `useActionState` with what was sent, as the review form's does
 * (`lib/reviews/review-form-state.ts`); one about the quote's state is the page's, by redirect.
 */
export type RfqRejectFormState =
  | { readonly refusal: null }
  | { readonly refusal: RfqRejectFormRefusal; readonly reasonCode: string | null; readonly comment: string };

export const IDLE_REJECT_FORM: RfqRejectFormState = { refusal: null };

const REFUSAL_KEY: Record<RfqRejectFormRefusal, MessageKey> = {
  reasonRequired: 'account.quoteRequest.error.RFQ_DECLINE_REASON_REQUIRED',
  reasonUnavailable: 'account.quoteRequest.error.RFQ_DECLINE_REASON_UNAVAILABLE',
  failed: 'account.quoteRequest.rejectFailed',
};

const COMMENT_MAX = rejectRevisionSchema.shape.reason.unwrap().maxLength ?? undefined;

export function RfqRejectWithoutScript({
  rfqId,
  revision,
  reasons,
  locale,
  action,
}: {
  rfqId: string;
  revision: number;
  reasons: readonly QuoteDeclineReasonRef[];
  locale: string;
  action: (state: RfqRejectFormState, formData: FormData) => Promise<RfqRejectFormState>;
}): ReactNode {
  const t = useTranslator(locale);
  const [state, formAction] = useActionState(action, IDLE_REJECT_FORM);
  return (
    <details
      className="hidden w-full [@media(scripting:none)]:block"
      data-testid="reject-without-script"
      open={state.refusal !== null || undefined}
    >
      <summary className="btn btn--ghost min-h-touch">{t('quoteRequests.actions.reject')}</summary>
      <form action={formAction} className="b2b-stacked b2b-auth__form mt-2 max-w-[520px]">
        <input type="hidden" name="rfqId" value={rfqId} />
        <input type="hidden" name="expectedRevisionNumber" value={revision} />
        {state.refusal !== null ? (
          <p role="alert" tabIndex={-1} autoFocus className="b2b-auth__error m-0">
            {t(REFUSAL_KEY[state.refusal])}
          </p>
        ) : null}
        {reasons.length > 0 ? (
          <fieldset className="b2b-auth__field m-0 border-0 p-0">
            <legend className="mb-1 p-0 font-semibold">{t('account.quoteRequest.decline.reasons')}</legend>
            {reasons.map((reason) => (
              <label key={reason.code} className="flex min-h-touch items-center gap-2 [overflow-wrap:anywhere]">
                <input
                  type="radio"
                  name="reasonCode"
                  value={reason.code}
                  required
                  defaultChecked={state.refusal !== null && state.reasonCode === reason.code}
                />
                {reason.name}
              </label>
            ))}
          </fieldset>
        ) : null}
        <div className="b2b-auth__field">
          <label htmlFor={`${rfqId}-reject-comment`}>{t('account.quoteRequest.decline.comment')}</label>
          <textarea
            id={`${rfqId}-reject-comment`}
            name="comment"
            rows={4}
            maxLength={COMMENT_MAX}
            defaultValue={state.refusal !== null ? state.comment : ''}
          />
          <p className="text-[13px] text-muted">
            {t(reasons.length > 0 ? 'account.quoteRequest.decline.hint' : 'account.quoteRequest.decline.hintComment')}
          </p>
        </div>
        <div>
          <button type="submit" className="btn btn--danger min-h-touch">
            {t('account.quoteRequest.decline.confirm')}
          </button>
        </div>
      </form>
    </details>
  );
}
