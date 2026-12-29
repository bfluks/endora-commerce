'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { rejectRevisionSchema, type QuoteDeclineReasonRef } from '@endora-commerce/contracts';
import type { MessageKey } from '../../lib/i18n/messages';
import { ModalDialog, ModalDialogAction, ModalDialogClose } from '../ModalDialog';
import { useTranslator } from '../../lib/i18n/translation-overrides';

/**
 * `specs/225-quote-decline-reasons/` (contracts/ui.md, FR-010 – FR-013) — *Reject* on the buyer's
 * quote page: the active reasons as one radio group when there are any, an optional comment and one
 * confirm. While reasons are offered, confirming without one sends nothing. The server's *required*
 * and *unavailable* refusals reload the list and keep the comment; a success is the action's redirect
 * back to the page, which then shows the closed quote.
 */
export interface RfqRejectInput {
  rfqId: string;
  expectedRevisionNumber: number;
  reasonCode?: string;
  comment: string;
}

/** What a refused decline answers; any other refusal redirects to the page with its sentence. */
export type RfqRejectRefusal = 'reasonRequired' | 'reasonUnavailable' | 'failed';

type Problem = 'missing' | RfqRejectRefusal;

const PROBLEM_KEY: Record<Problem, MessageKey> = {
  missing: 'account.quoteRequest.decline.reasonMissing',
  reasonRequired: 'account.quoteRequest.error.RFQ_DECLINE_REASON_REQUIRED',
  reasonUnavailable: 'account.quoteRequest.error.RFQ_DECLINE_REASON_UNAVAILABLE',
  failed: 'account.quoteRequest.rejectFailed',
};

const COMMENT_MAX = rejectRevisionSchema.shape.reason.unwrap().maxLength ?? undefined;

export function RfqRejectDialog({
  rfqId,
  expectedRevisionNumber,
  locale,
  reasons,
  loadReasons,
  rejectAction,
  triggerClassName = 'btn btn--outline',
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
  const groupRef = useRef<HTMLDivElement>(null);

  const refresh = async (): Promise<void> => {
    let next: QuoteDeclineReasonRef[] | null;
    try {
      next = await loadReasons();
    } catch {
      next = null;
    }
    if (next === null) return;
    const fresh = next;
    setList(fresh);
    setChosen((code) => (fresh.some((reason) => reason.code === code) ? code : null));
  };

  // A refusal about the reason sends the keyboard back to the list it is about.
  useEffect(() => {
    if (problem !== null && problem !== 'failed') groupRef.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, [problem, list]);

  const confirm = async (): Promise<void> => {
    if (list.length > 0 && chosen === null) {
      setProblem('missing');
      // Keeps the dialog open: `ModalDialogAction` closes only on success or a redirect.
      throw new Error('reason missing');
    }
    setProblem(null);
    const answer = await rejectAction({
      rfqId,
      expectedRevisionNumber,
      ...(chosen !== null ? { reasonCode: chosen } : {}),
      comment: comment.trim(),
    });
    if (!answer) return;
    if (answer.refusal === 'reasonUnavailable') setChosen(null);
    if (answer.refusal !== 'failed') await refresh();
    setProblem(answer.refusal);
    throw new Error(answer.refusal);
  };

  const problemText = problem !== null ? t(PROBLEM_KEY[problem]) : null;
  const besideList = problem !== null && problem !== 'failed' && list.length > 0;

  return (
    <ModalDialog
      triggerLabel={t('quoteRequests.actions.reject')}
      triggerClassName={triggerClassName}
      title={t('account.quoteRequest.decline.title')}
      closeLabel={t('account.common.close')}
      onOpen={(): void => {
        setProblem(null);
        void refresh();
      }}
      footer={
        <>
          <ModalDialogClose className="btn btn--outline">{t('account.common.cancel')}</ModalDialogClose>
          <ModalDialogAction className="btn btn--danger" pendingLabel={t('account.quoteRequest.decline.pending')} action={confirm}>
            <span data-testid="reject-confirm">{t('account.quoteRequest.decline.confirm')}</span>
          </ModalDialogAction>
        </>
      }
    >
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
          <p id={`${id}-reasons`} className="m-0 mb-1 font-semibold">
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
            <p id={`${id}-problem`} className="mt-1 mb-0 text-[13px] text-bad">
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
        <p className="mt-1 mb-0 text-[13px] text-muted">{t('account.quoteRequest.decline.hint')}</p>
      </div>
      <div role="status">
        {problem !== null && !besideList ? <p className="mt-2 mb-0 text-[13px] text-bad">{problemText}</p> : null}
      </div>
    </ModalDialog>
  );
}
