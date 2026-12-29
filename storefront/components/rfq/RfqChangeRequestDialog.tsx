'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { QUOTE_CHANGE_REQUEST_COMMENT_MAX } from '@endora-commerce/contracts';
import type { MessageKey } from '../../lib/i18n/messages';
import { ModalDialog, ModalDialogAction, ModalDialogClose } from '../ModalDialog';
import { useTranslator } from '../../lib/i18n/translation-overrides';

/**
 * `specs/225-quote-decline-reasons/` (contracts/ui.md, FR-030, FR-031) — *Ask for a change* on an
 * offer awaiting the buyer's answer: one required comment. A blank comment sends nothing; a success
 * is the action's redirect back to the page, which then reads *Being changed*.
 */
export interface RfqChangeRequestInput {
  rfqId: string;
  expectedRevisionNumber: number;
  comment: string;
}

/** What a failed request answers; a refusal about the quote's state redirects with its sentence. */
export type RfqChangeRequestRefusal = 'rateLimited' | 'failed';

type Problem = 'missing' | RfqChangeRequestRefusal;

const PROBLEM_KEY: Record<Problem, MessageKey> = {
  missing: 'account.quoteRequest.change.commentMissing',
  rateLimited: 'account.quoteRequest.change.rateLimited',
  failed: 'account.quoteRequest.change.failed',
};

export function RfqChangeRequestDialog({
  rfqId,
  expectedRevisionNumber,
  locale,
  requestChangeAction,
  triggerClassName = 'btn btn--outline',
}: {
  rfqId: string;
  expectedRevisionNumber: number;
  locale: string;
  requestChangeAction: (input: RfqChangeRequestInput) => Promise<{ refusal: RfqChangeRequestRefusal } | void>;
  triggerClassName?: string;
}): ReactNode {
  const t = useTranslator(locale);
  const id = useId();
  const [comment, setComment] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  const confirm = async (): Promise<void> => {
    const text = comment.trim();
    if (text === '') {
      setProblem('missing');
      fieldRef.current?.focus();
      // Keeps the dialog open: `ModalDialogAction` closes only on success or a redirect.
      throw new Error('comment missing');
    }
    setProblem(null);
    const answer = await requestChangeAction({ rfqId, expectedRevisionNumber, comment: text });
    if (!answer) return;
    setProblem(answer.refusal);
    throw new Error(answer.refusal);
  };

  const missing = problem === 'missing';

  return (
    <ModalDialog
      triggerLabel={t('quoteRequests.actions.requestChange')}
      triggerClassName={triggerClassName}
      title={t('account.quoteRequest.change.title')}
      closeLabel={t('account.common.close')}
      onOpen={(): void => setProblem(null)}
      footer={
        <>
          <ModalDialogClose className="btn btn--outline">{t('account.common.cancel')}</ModalDialogClose>
          <ModalDialogAction className="btn btn--dark" pendingLabel={t('account.quoteRequest.change.pending')} action={confirm}>
            <span data-testid="change-confirm">{t('account.quoteRequest.change.confirm')}</span>
          </ModalDialogAction>
        </>
      }
    >
      <div className="b2b-auth__field">
        <label htmlFor={`${id}-comment`}>{t('account.quoteRequest.change.comment')}</label>
        <textarea
          ref={fieldRef}
          id={`${id}-comment`}
          name="comment"
          rows={5}
          aria-required="true"
          maxLength={QUOTE_CHANGE_REQUEST_COMMENT_MAX}
          value={comment}
          onChange={(e): void => {
            setComment(e.target.value);
            if (missing) setProblem(null);
          }}
          aria-invalid={missing || undefined}
          aria-describedby={missing ? `${id}-problem` : undefined}
          data-autofocus=""
        />
        {missing ? (
          <p id={`${id}-problem`} className="mt-1 mb-0 text-[13px] text-bad">
            {t(PROBLEM_KEY.missing)}
          </p>
        ) : null}
        <p className="mt-1 mb-0 text-[13px] text-muted">{t('account.quoteRequest.change.hint')}</p>
      </div>
      <div role="status">
        {problem !== null && !missing ? <p className="mt-2 mb-0 text-[13px] text-bad">{t(PROBLEM_KEY[problem])}</p> : null}
      </div>
    </ModalDialog>
  );
}
