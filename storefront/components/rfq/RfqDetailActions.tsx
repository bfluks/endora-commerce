import type { ReactNode } from 'react';
import { tForLocale } from '../../lib/i18n/messages';
import { rejectRevisionSchema, type QuoteDeclineReasonRef } from '@endora-commerce/contracts';
import type { RfqStatus } from '../../lib/api/rfq';
import type { RfqValidityGate } from '../../lib/quote-requests/validity';
import { RfqValidityNotice } from './RfqValidityNotice';
import { RfqRejectDialog, type RfqRejectInput, type RfqRejectRefusal } from './RfqRejectDialog';
import {
  RfqChangeRequestDialog,
  type RfqChangeRequestInput,
  type RfqChangeRequestRefusal,
} from './RfqChangeRequestDialog';

/**
 * The action row on the buyer's quote-request detail, lifted out of the page so
 * the one thing this change is about — which controls refuse to be pressed, and
 * whether the reason is on screen beside them — is assertable from rendered
 * markup. The page itself is an async Server Component that reads a session and
 * calls the API, and the storefront harness is SSR-only.
 *
 * Presentational: the server actions arrive as props, exactly as
 * `CartApprovalBanner` takes its own; *Reject* and *Ask for a change* open their windows.
 *
 * The order inside it is the owner's decision of 2026-08-29 read at the level
 * of one component: the notice comes **before** the controls it disables, so
 * the buyer reads why before they meet the inert button. A `disabled` button is
 * out of the tab order and announces nothing (!1141 found the same on the
 * operator's screen), so the sentence cannot live on the control — it lives
 * next to it, and the control points at it with `aria-describedby`.
 */
export interface RfqDetailActionsProps {
  rfqId: string;
  status: RfqStatus;
  currentRevisionNumber: number;
  awaitingCustomerRevisionAcceptance: boolean;
  /** What the validity deadline currently refuses, and the sentence for it. */
  gate: RfqValidityGate;
  locale: string;
  acceptAction: (formData: FormData) => Promise<void>;
  rejectAction: (input: RfqRejectInput) => Promise<{ refusal: RfqRejectRefusal } | void>;
  /** The same decline as a form, for a browser without JavaScript, where the window cannot open. */
  rejectFormAction?: (formData: FormData) => Promise<void>;
  /** `specs/225-quote-decline-reasons/` (FR-030) — the change-request window's action. */
  requestChangeAction: (input: RfqChangeRequestInput) => Promise<{ refusal: RfqChangeRequestRefusal } | void>;
  /** The active decline reasons, in list order; empty = none is asked (FR-010). */
  declineReasons: readonly QuoteDeclineReasonRef[];
  loadDeclineReasons: () => Promise<QuoteDeclineReasonRef[] | null>;
  /**
   * `specs/225-quote-decline-reasons/` (FR-033) — a change is requested and the seller has not
   * answered: *Reject* stays, *Accept* goes. `undefined` = a backend without change requests, which
   * is not offered *Ask for a change* either.
   */
  beingChanged?: boolean | undefined;
  convertAction: (formData: FormData) => Promise<void>;
  resubmitAction: (formData: FormData) => Promise<void>;
  /**
   * `specs/170-organization-roles/` (FR-030, FR-057) — "place order" fills the basket, so it is
   * offered only when the member's role holds `carts.create`. Defaults to `true`.
   */
  canConvert?: boolean;
  /** FR-040 — resubmitting raises a new quote request: `quote_requests.create`. Defaults to `true`. */
  canResubmit?: boolean;
  /**
   * `specs/199-quote-request-parties/` checkpoint B D-8 — why the server would refuse "place order"
   * (and resubmit) for this viewer: `head_office_contact` when the viewer belongs to another
   * Organization than the quote's. Issue #2371: one info note (`role="note"`) covering both
   * missing actions, plus disabled Place order / Submit again that point at it.
   */
  convertRefusal?: 'head_office_contact' | null;
  /** Issue #3558 — a line has no variant and only the seller can set it: said in a note, *Place order* waits. */
  awaitingSeller?: boolean;
}

const NOTICE_ID = 'rfq-validity-notice';
const COMMENT_MAX = rejectRevisionSchema.shape.reason.unwrap().maxLength ?? undefined;
/** Issue #2371 — outside-org refusal note; disabled Place order / Submit again point here. */
const CONVERT_REFUSAL_ID = 'rfq-convert-refusal-notice';
const AWAITING_SELLER_ID = 'rfq-awaiting-seller-notice';
const NOTE_STYLE = {
  color: 'var(--ink-900)',
  background: 'var(--surface)',
  border: '1px solid var(--line)',
  borderRadius: 'var(--r-sm)',
  padding: '10px 12px',
  marginBottom: 12,
  fontSize: 13,
} as const;

export function RfqDetailActions({
  rfqId,
  status,
  currentRevisionNumber,
  awaitingCustomerRevisionAcceptance,
  gate,
  locale,
  acceptAction,
  rejectAction,
  rejectFormAction,
  requestChangeAction,
  declineReasons,
  loadDeclineReasons,
  beingChanged,
  convertAction,
  resubmitAction,
  canConvert = true,
  canResubmit = true,
  convertRefusal = null,
  awaitingSeller = false,
}: RfqDetailActionsProps): ReactNode {
  const t = tForLocale(locale);
  /**
   * Resubmit is the remedy both blocked sentences name, and !1137 leaves it
   * ungated deliberately — it raises a new request at current prices, carrying
   * no deadline. When the deadline has taken the primary action away it becomes
   * the primary action itself, so the view keeps exactly one filled button and
   * that button points at the one thing that works (Von Restorff). Until then
   * it stays subordinate to Accept or Place order.
   */
  const anythingBlocked = gate.acceptBlocked || gate.convertBlocked;
  /**
   * Approved / Canceled / Superseded — statuses where Place order and/or Submit again are the
   * expected actions for the quote organization (issue #2371.3; the issue says "Rejected", the
   * storefront status is `Canceled`). On a Superseded quote *Submit again* is the only action
   * left (`specs/219-quote-base-document/`, FR-054).
   */
  const outsideOrgActionStatus = status === 'Approved' || status === 'Canceled' || status === 'Superseded';
  const showConvertRefusal = status === 'Approved' && canConvert && convertRefusal !== null;
  const showResubmitRefusal = canResubmit && convertRefusal !== null && outsideOrgActionStatus;
  // Note even when both abilities are off: the sentence still explains why the actions are gone.
  const showOutsideOrgNote = convertRefusal !== null && outsideOrgActionStatus;
  const changing = beingChanged === true;
  // `specs/225-quote-decline-reasons/` (FR-013, FR-030) — the request's own rule: an open quote whose
  // offer awaits the answer, whatever its date says.
  const awaitingAnswer = awaitingCustomerRevisionAcceptance && !changing;
  const offerChange =
    awaitingAnswer && beingChanged !== undefined && (status === 'Pending' || status === 'Created from admin');
  // Issue #3558 — what the note says (only the seller can complete a line) holds while a change is
  // requested too, and it takes no answer away: every one stays beside it.
  const showAwaitingSeller = awaitingSeller && (status === 'Approved' || awaitingCustomerRevisionAcceptance || changing);

  return (
    <>
      <RfqValidityNotice noticeKey={gate.noticeKey} id={NOTICE_ID} locale={locale} />

      {/*
        Issue #2371 — one note for the whole outside-Organization case (Place order and
        Submit again). Same placement as RfqValidityNotice (Proximity): above the row,
        normal ink, `role="note"` (not `alert` — nothing broke). Disabled controls keep
        the expected actions visible and name this note with aria-describedby.
      */}
      {showOutsideOrgNote ? (
        <p
          id={CONVERT_REFUSAL_ID}
          role="note"
          style={NOTE_STYLE}
        >
          {t(`account.quoteRequest.error.RFQ_PARTY_CHANGE_NOT_ALLOWED.${convertRefusal}`)}
        </p>
      ) : null}
      {showAwaitingSeller ? (
        <p id={AWAITING_SELLER_ID} role="note" style={NOTE_STYLE}>
          {t('account.quoteRequest.error.QUOTE_AWAITING_SELLER')}
        </p>
      ) : null}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {awaitingAnswer ? (
          <form action={acceptAction}>
            <input type="hidden" name="rfqId" value={rfqId} />
            <input type="hidden" name="expectedRevisionNumber" value={currentRevisionNumber} />
            <button
              type="submit"
              className="btn btn--dark min-h-touch"
              disabled={gate.acceptBlocked}
              aria-describedby={gate.acceptBlocked ? NOTICE_ID : undefined}
            >
              {t('quoteRequests.actions.acceptRevision')}
            </button>
          </form>
        ) : null}
        {offerChange ? (
          <RfqChangeRequestDialog
            rfqId={rfqId}
            expectedRevisionNumber={currentRevisionNumber}
            locale={locale}
            requestChangeAction={requestChangeAction}
            // A window, so it needs a script: without one there is nothing it could open.
            triggerClassName="btn btn--outline min-h-touch [@media(scripting:none)]:hidden"
          />
        ) : null}
        {/*
          Reject is never gated. !1137 refuses it nowhere: declining a lapsed offer consumes no
          price the seller committed to, and refusing it would leave the buyer no way to clear a
          row they have already been told is dead. Spec 225 (FR-033) keeps it on a quote being
          changed.
        */}
        {awaitingAnswer || changing ? (
          <RfqRejectDialog
            rfqId={rfqId}
            expectedRevisionNumber={currentRevisionNumber}
            locale={locale}
            reasons={declineReasons}
            loadReasons={loadDeclineReasons}
            rejectAction={rejectAction}
            {...(rejectFormAction ? { triggerClassName: 'btn btn--ghost min-h-touch [@media(scripting:none)]:hidden' } : {})}
          />
        ) : null}
        {(awaitingAnswer || changing) && rejectFormAction ? (
          <RejectWithoutScript
            rfqId={rfqId}
            revision={currentRevisionNumber}
            reasons={declineReasons}
            locale={locale}
            action={rejectFormAction}
          />
        ) : null}

        {showConvertRefusal ? (
          <button
            type="button"
            className="btn btn--dark"
            disabled
            aria-describedby={CONVERT_REFUSAL_ID}
          >
            {t('quoteRequests.actions.placeOrder')}
          </button>
        ) : null}
        {status === 'Approved' && canConvert && convertRefusal === null ? (
          <form action={convertAction}>
            <input type="hidden" name="rfqId" value={rfqId} />
            <button
              type="submit"
              className="btn btn--dark"
              disabled={gate.convertBlocked || awaitingSeller}
              aria-describedby={
                [gate.convertBlocked ? NOTICE_ID : null, awaitingSeller ? AWAITING_SELLER_ID : null]
                  .filter((id) => id !== null)
                  .join(' ') || undefined
              }
            >
              {t('quoteRequests.actions.placeOrder')}
            </button>
          </form>
        ) : null}

        {showResubmitRefusal ? (
          <button
            type="button"
            className="btn btn--outline"
            disabled
            aria-describedby={CONVERT_REFUSAL_ID}
          >
            {t('quoteRequests.resubmit')}
          </button>
        ) : null}
        {canResubmit && convertRefusal === null ? (
          <form action={resubmitAction}>
            <input type="hidden" name="rfqId" value={rfqId} />
            <button type="submit" className={anythingBlocked ? 'btn btn--dark' : 'btn btn--outline'}>
              {t('quoteRequests.resubmit')}
            </button>
          </form>
        ) : null}
      </div>
    </>
  );
}

/**
 * *Reject* where JavaScript does not run and its window cannot open: the same fields in a disclosure,
 * shown by the `scripting` media feature only. The page answers a refusal with its sentence.
 */
function RejectWithoutScript({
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
  action: (formData: FormData) => Promise<void>;
}): ReactNode {
  const t = tForLocale(locale);
  return (
    <details className="hidden w-full [@media(scripting:none)]:block" data-testid="reject-without-script">
      <summary className="btn btn--ghost min-h-touch">{t('quoteRequests.actions.reject')}</summary>
      <form action={action} className="b2b-stacked b2b-auth__form mt-2 max-w-[520px]">
        <input type="hidden" name="rfqId" value={rfqId} />
        <input type="hidden" name="expectedRevisionNumber" value={revision} />
        {reasons.length > 0 ? (
          <fieldset className="b2b-auth__field m-0 border-0 p-0">
            <legend className="mb-1 p-0 font-semibold">{t('account.quoteRequest.decline.reasons')}</legend>
            {reasons.map((reason) => (
              <label key={reason.code} className="flex min-h-touch items-center gap-2 [overflow-wrap:anywhere]">
                <input type="radio" name="reasonCode" value={reason.code} required />
                {reason.name}
              </label>
            ))}
          </fieldset>
        ) : null}
        <div className="b2b-auth__field">
          <label htmlFor={`${rfqId}-reject-comment`}>{t('account.quoteRequest.decline.comment')}</label>
          <textarea id={`${rfqId}-reject-comment`} name="comment" rows={4} maxLength={COMMENT_MAX} />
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
