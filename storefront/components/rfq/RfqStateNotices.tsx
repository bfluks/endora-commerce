import type { ReactNode } from 'react';
import type { RfqDetail } from '../../lib/api/rfq';
import { tForLocale, type MessageKey } from '../../lib/i18n/messages';
import { format } from '../../lib/i18n/format';
import { formatDayAndTime } from '../../lib/i18n/moment';

const BAD_BOX = {
  background: 'var(--bad-50)',
  color: 'var(--bad-700)',
  padding: 10,
  borderRadius: 'var(--r-sm)',
  border: '1px solid var(--bad-100)',
  marginBottom: 18,
  fontSize: 13,
} as const;

/** Free text the customer or the seller wrote: as text, its line breaks kept, long words wrapped. */
const FREE_TEXT = 'whitespace-pre-line [overflow-wrap:anywhere]';

const CLOSER_KEY: Record<'customer' | 'admin' | 'unrecorded', MessageKey> = {
  customer: 'account.quoteRequest.closed.byCustomer',
  admin: 'account.quoteRequest.closed.bySeller',
  unrecorded: 'account.quoteRequest.closed.unrecorded',
};

/**
 * Why a quote was closed (`specs/225-quote-decline-reasons/` FR-021, FR-024): who closed it, the
 * reason and the comment. A closer that is not recorded, or one this page does not know, names
 * nobody. A backend that sends no closer, and a quote that is not *Canceled*, show the free text as
 * before, under the label it always had.
 */
export function RfqClosureNotice({ rfq, locale }: { rfq: RfqDetail; locale: string }): ReactNode {
  const t = tForLocale(locale);
  const closureKnown = rfq.status === 'Canceled' && rfq.canceledBy !== undefined;
  const reason = closureKnown ? rfq.declineReason : null;
  if (!closureKnown && !rfq.cancellationReason) return null;
  const closer = rfq.canceledBy === 'customer' || rfq.canceledBy === 'admin' ? rfq.canceledBy : 'unrecorded';
  return (
    <div style={BAD_BOX}>
      {closureKnown ? (
        <p className="m-0">
          <strong>{t(CLOSER_KEY[closer])}</strong>
        </p>
      ) : null}
      {reason ? (
        <p className={`m-0 ${FREE_TEXT}`}>
          <strong>{t('account.quoteRequest.closed.reason')} </strong>
          {reason.name}
        </p>
      ) : null}
      {rfq.cancellationReason ? (
        <p className={`m-0 ${FREE_TEXT}`}>
          <strong>{t(reason ? 'account.quoteRequest.closed.comment' : 'account.quoteRequest.cancellationReason')} </strong>
          {rfq.cancellationReason}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A quote being changed (`specs/225-quote-decline-reasons/` FR-030, FR-033): the seller is preparing
 * an answer, and the comment the change was asked with, as text.
 */
export function RfqBeingChangedNotice({
  changeRequest,
  locale,
  timeZone,
}: {
  changeRequest: RfqDetail['changeRequest'];
  locale: string;
  timeZone: string;
}): ReactNode {
  const t = tForLocale(locale);
  return (
    <div
      // The soft accent stays light in dark mode, so its ink is the accent too, for every line in it.
      className="bg-accent-soft text-accent"
      style={{
        border: '1px solid var(--brand-100)',
        borderRadius: 'var(--r-md)',
        padding: 12,
        marginBottom: 18,
        fontSize: 13,
      }}
    >
      <p className="m-0">
        <strong>{t('account.quoteRequest.beingChanged.notice')}</strong>
      </p>
      {changeRequest ? (
        <>
          <p className="m-0">
            {format(t('account.quoteRequest.beingChanged.requested'), {
              date: formatDayAndTime(changeRequest.requestedAt, locale, timeZone),
            })}
          </p>
          <p className={`m-0 mt-1 ${FREE_TEXT}`}>
            <strong>{t('account.quoteRequest.closed.comment')} </strong>
            {changeRequest.comment}
          </p>
        </>
      ) : null}
    </div>
  );
}
