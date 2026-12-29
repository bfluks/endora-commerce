'use client';

import { unstable_rethrow } from 'next/navigation';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { rejectRevisionSchema, type QuoteDeclineReasonRef } from '@endora-commerce/contracts';
import type { MessageKey } from '../../lib/i18n/messages';
import { ModalDialog, ModalDialogAction, ModalDialogClose } from '../ModalDialog';
import { useTranslator } from '../../lib/i18n/translation-overrides';

/**
 * `specs/225-quote-decline-reasons/` (contracts/ui.md, FR-010 – FR-013) — *Reject* on the buyer's
 * quote page: the active reasons as one radio group when there are any, an optional comment and one
 * confirm. While reasons are offered, confirming without one sends nothing. The server's *required*
 * and *unavailable* refusals reload the list and keep the comment; a list that cannot be read, or has
 * no reason left, is said as such. A success is the action's redirect back to the page, which then
 * shows the closed quote.
 */
export interface RfqRejectInput {
  rfqId: string;
  expectedRevisionNumber: number;
  reasonCode?: string;
  comment: string;
}

/** What a refused decline answers; any other refusal redirects to the page with its sentence. */
export type RfqRejectRefusal = 'reasonRequired' | 'reasonUnavailable' | 'signedOut' | 'failed';

/** After a refusal about the reason, the list could not be read again, or no reason is left in it. */
type Problem = 'missing' | 'reasonsUnreadable' | 'reasonsGone' | RfqRejectRefusal;

const PROBLEM_KEY: Record<Problem, MessageKey> = {
  missing: 'account.quoteRequest.decline.reasonMissing',
  reasonRequired: 'account.quoteRequest.error.RFQ_DECLINE_REASON_REQUIRED',
  reasonUnavailable: 'account.quoteRequest.error.RFQ_DECLINE_REASON_UNAVAILABLE',
  reasonsUnreadable: 'account.quoteRequest.decline.reasonsUnreadable',
  reasonsGone: 'account.quoteRequest.decline.reasonsGone',
  signedOut: 'account.quoteRequest.signedOut',
  failed: 'account.quoteRequest.rejectFailed',
};

/** The problems said beside the list, which takes the focus; the others are said under the comment. */
const ABOUT_THE_LIST: ReadonlySet<Problem> = new Set(['missing', 'reasonRequired', 'reasonUnavailable']);

/** Thrown to keep the window open: `ModalDialogAction` closes only on success or a redirect. */
class Refused extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

const COMMENT_MAX = rejectRevisionSchema.shape.reason.unwrap().maxLength ?? undefined;

export function RfqRejectDialog({
  rfqId,
  expectedRevisionNumber,
  locale,
  reasons,
  loadReasons,
  rejectAction,
  triggerClassName = 'btn btn--ghost min-h-touch',
}: {
  rfqId: string;
  expectedRevisionNumber: number;
  locale: string;
  /** The active reasons read with the page; read again on open and after a refusal. */
  reasons: readonly QuoteDeclineReasonRef[];
  /** `null` when they could not be read: the list on screen stays. */
  loadReasons: () => Promise<QuoteDeclineReasonRef[] | null>;
  rejectAction: (input: RfqRejectInput) => Promise<{ refusal: RfqRejectRefusal } | void>;
  triggerClassName?: string;
}): ReactNode {
  const t = useTranslator(locale);
  const id = useId();
  const [list, setList] = useState<readonly QuoteDeclineReasonRef[]>(reasons);
  const [chosen, setChosen] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  // The offer on screen when the window opened is the one answered, whatever the page reads since.
  const revision = useRef(expectedRevisionNumber);
  const groupRef = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);

  /** The list read again, or `null` when it could not be. */
  const refresh = async (): Promise<readonly QuoteDeclineReasonRef[] | null> => {
    let next: QuoteDeclineReasonRef[] | null;
    try {
      next = await loadReasons();
    } catch {
      next = null;
    }
    if (next === null) return null;
    const fresh = next;
    setList(fresh);
    setChosen((code) => (fresh.some((reason) => reason.code === code) ? code : null));
    return fresh;
  };

  const besideList = problem !== null && ABOUT_THE_LIST.has(problem) && list.length > 0;

  // A problem with the reason sends the keyboard back to the list; any other is brought into view,
  // under a comment that may have scrolled it out on a small screen.
  useEffect(() => {
    if (problem === null) return;
    if (besideList) groupRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    else messageRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [problem, list, besideList]);

  const confirm = async (): Promise<void> => {
    if (list.length > 0 && chosen === null) {
      setProblem('missing');
      throw new Refused('missing');
    }
    setProblem(null);
    let answer: { refusal: RfqRejectRefusal } | void;
    try {
      answer = await rejectAction({
        rfqId,
        expectedRevisionNumber: revision.current,
        ...(chosen !== null ? { reasonCode: chosen } : {}),
        comment: comment.trim(),
      });
    } catch (err) {
      unstable_rethrow(err);
      // The action never answered: the network, a deploy in between, a timeout.
      console.error('[quote-requests] reject did not complete', err);
      setProblem('failed');
      throw new Refused('failed');
    }
    if (!answer) return;
    let next: Problem = answer.refusal;
    if (answer.refusal === 'reasonRequired' || answer.refusal === 'reasonUnavailable') {
      if (answer.refusal === 'reasonUnavailable') setChosen(null);
      const fresh = await refresh();
      if (fresh === null) next = 'reasonsUnreadable';
      else if (fresh.length === 0) next = 'reasonsGone';
    }
    setProblem(next);
    throw new Refused(next);
  };

  const problemText = problem !== null ? t(PROBLEM_KEY[problem]) : null;

  return (
    <ModalDialog
      triggerLabel={t('quoteRequests.actions.reject')}
      triggerClassName={triggerClassName}
      title={t('account.quoteRequest.decline.title')}
      closeLabel={t('account.common.close')}
      onOpen={(): void => {
        revision.current = expectedRevisionNumber;
        setProblem(null);
        void refresh();
      }}
      footer={
        <>
          <ModalDialogClose className="btn btn--outline">{t('account.common.cancel')}</ModalDialogClose>
          <ModalDialogAction
            className="btn btn--danger"
            pendingLabel={t('account.quoteRequest.decline.pending')}
            action={confirm}
            refocusOnError={(err): boolean => err instanceof Refused && !ABOUT_THE_LIST.has(err.problem)}
          >
            <span data-testid="reject-confirm">{t('account.quoteRequest.decline.confirm')}</span>
          </ModalDialogAction>
        </>
      }
    >
      <div className="b2b-stacked b2b-auth__form">
        {list.length > 0 ? (
          <div
            ref={groupRef}
            role="radiogroup"
            aria-labelledby={`${id}-reasons`}
            aria-required="true"
            aria-invalid={besideList || undefined}
            aria-describedby={besideList ? `${id}-problem` : undefined}
            className="b2b-auth__field"
          >
            <p id={`${id}-reasons`} className="font-semibold">
              {t('account.quoteRequest.decline.reasons')}
            </p>
            {list.map((reason, index) => (
              <label key={reason.code} className="flex min-h-touch items-center gap-2 [overflow-wrap:anywhere]">
                <input
                  type="radio"
                  name="reasonCode"
                  value={reason.code}
                  checked={chosen === reason.code}
                  onChange={(): void => {
                    setChosen(reason.code);
                    if (problem === 'missing') setProblem(null);
                  }}
                  {...(index === 0 ? { 'data-autofocus': '' } : {})}
                />
                {reason.name}
              </label>
            ))}
            {besideList ? (
              <p id={`${id}-problem`} className="b2b-auth__error">
                {problemText}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="b2b-auth__field">
          <label htmlFor={`${id}-comment`}>{t('account.quoteRequest.decline.comment')}</label>
          <textarea
            id={`${id}-comment`}
            name="reason"
            rows={4}
            value={comment}
            onChange={(e): void => setComment(e.target.value)}
            {...(COMMENT_MAX !== undefined ? { maxLength: COMMENT_MAX } : {})}
            {...(list.length === 0 ? { 'data-autofocus': '' } : {})}
          />
          <p className="text-[13px] text-muted">
            {t(list.length > 0 ? 'account.quoteRequest.decline.hint' : 'account.quoteRequest.decline.hintComment')}
          </p>
        </div>
      </div>
      <div role="status">
        {problem !== null && !besideList ? (
          <p ref={messageRef} className="b2b-auth__error mt-[14px] mb-0">
            {problemText}
          </p>
        ) : null}
      </div>
    </ModalDialog>
  );
}
