import type { ReactNode } from 'react';
import type { RfqStatus } from '../../lib/api/rfq';
import { tForLocale } from '../../lib/i18n/messages';
import { quoteRequestStatusLabel } from '../../lib/account/labels';

const TONE: Record<RfqStatus, string> = {
  Pending: 'industria-status--processing',
  'Created from admin': 'industria-status--processing',
  Approved: 'industria-status--paid',
  Completed: 'industria-status--delivered',
  Canceled: 'industria-status--draft',
  Expired: 'industria-status--draft',
  // `specs/219-quote-base-document/` (FR-050) — closed, as Canceled and Expired.
  Superseded: 'industria-status--draft',
};

/**
 * A quote request's badge in the list and on its page. *Being changed* and *awaiting your
 * acceptance* stand in place of the status they belong to (`specs/225-quote-decline-reasons/`
 * DR-3: being changed is not a status).
 */
export function RfqStatusBadge({
  status,
  awaiting,
  beingChanged = false,
  locale,
}: {
  status: RfqStatus;
  awaiting: boolean;
  beingChanged?: boolean | undefined;
  locale: string;
}): ReactNode {
  const t = tForLocale(locale);
  if (beingChanged || awaiting) {
    return (
      <span className="industria-status industria-status--processing">
        {t(beingChanged ? 'account.quoteRequestStatus.beingChanged' : 'account.quoteRequestStatus.awaitingAcceptance')}
      </span>
    );
  }
  return <span className={`industria-status ${TONE[status] ?? 'industria-status--draft'}`}>{quoteRequestStatusLabel(t, status)}</span>;
}
