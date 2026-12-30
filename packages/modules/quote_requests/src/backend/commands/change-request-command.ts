import { randomUUID } from 'node:crypto';
import { LockMode } from '@mikro-orm/core';
import {
  RFQ_CHANGE_ANSWERED_EVENT,
  RFQ_CHANGE_REQUESTED_EVENT,
  type RfqChangeAnsweredEvent,
  type RfqChangeRequestedEvent,
} from '@endora-commerce/contracts';
import type { Command } from '@endora-commerce/platform/commands';
import type { EventBase } from '@endora-commerce/platform/events';
import { QuoteRequest } from '../entities/quote-request.entity.js';
import { changeRequestRefusal, isBeingChanged } from '../services/change-request-state.js';
import type { RfqEventService } from '../services/rfq-event-service.js';
import type { RfqNotificationService } from '../services/rfq-notification-service.js';
import { lockUnchangedRow } from '../services/transition-lock.js';
import type { QuoteRequestAsRead } from './quote-request-buyer-commands.js';

export interface RequestChangeDeps {
  readonly eventService: Pick<RfqEventService, 'append'>;
  readonly notificationService: Pick<RfqNotificationService, 'record'>;
}

export interface RequestChangeInput {
  readonly quoteRequest: QuoteRequestAsRead;
  readonly customerAccountId: string;
  /** Trimmed, 1–2000 characters. Written to the history entry only. */
  readonly comment: string;
  readonly now: Date;
}

/**
 * `quote_request.request_change` — a buyer asks for a change to the offer
 * (`specs/225-quote-decline-reasons/` FR-030 – FR-035; research R-04, R-05). The caller's refusals
 * run on the plain read first; this Command judges them all again on the locked row, so any path
 * that runs it is held to the same rules.
 *
 * Writes the moment and the next number, takes the awaiting flag down (readers that know nothing of
 * this feature then offer no *Accept*), bumps `version`, appends `change-requested` with the comment
 * as `note` and records the notifications of a decline's row. The comment is in neither the audit
 * entry nor `rfq.change_requested.v1`.
 */
export function makeRequestChangeCommand(deps: RequestChangeDeps, input: RequestChangeInput): Command<QuoteRequest> {
  return {
    action: 'quote_request.request_change',
    objectType: 'quote_request',
    objectId: input.quoteRequest.id,
    run: async ({ em }) => {
      await lockUnchangedRow(em, input.quoteRequest, { refuseSuperseded: true, refuseOnRow: changeRequestRefusal });
      const rfq = await em.findOneOrFail(QuoteRequest, { id: input.quoteRequest.id }, { refresh: true });
      const before = { changeRequestNumber: rfq.changeRequestNumber, revisionNumber: rfq.currentRevisionNumber, version: rfq.version };
      rfq.changeRequestedAt = input.now;
      rfq.changeRequestNumber += 1;
      rfq.awaitingCustomerRevisionAcceptance = false;
      rfq.version += 1;
      await em.flush();

      const entry = await deps.eventService.append(
        {
          quoteRequestId: rfq.id,
          eventType: 'change-requested',
          actor: { customerAccountId: input.customerAccountId, roleLabel: 'Customer' },
          payload: {
            type: 'change-requested',
            note: input.comment,
            revisionNumber: rfq.currentRevisionNumber,
            changeRequestNumber: rfq.changeRequestNumber,
          },
        },
        em,
      );
      await deps.notificationService.record(em, {
        change: 'change_requested',
        sourceEvent: entry,
        rfq,
        actor: { customerAccountId: input.customerAccountId },
      });
      return {
        result: rfq,
        before,
        after: { changeRequestNumber: rfq.changeRequestNumber, revisionNumber: rfq.currentRevisionNumber, version: rfq.version },
      };
    },
    event: (rfq) => {
      const payload: RfqChangeRequestedEvent = {
        eventId: randomUUID(),
        occurredAt: input.now.toISOString(),
        rfqId: rfq.id,
        organizationId: rfq.organizationId,
        customerAccountId: input.customerAccountId,
        revisionNumber: rfq.currentRevisionNumber,
        changeRequestNumber: rfq.changeRequestNumber,
      };
      return { eventName: RFQ_CHANGE_REQUESTED_EVENT, payload: payload as EventBase };
    },
  };
}

export interface EndChangeRequestInput {
  /** The older quote, its row locked by the share. */
  readonly quoteRequestId: string;
  /** The quote whose share answers it. */
  readonly answeredByQuoteRequestId: string;
}

/**
 * `quote_request.end_change_request` — a shared quote based on this one, kept open, answers its
 * change request (FR-032, DR-14; research R-04). Run only as a child of `quote_request.share`, and
 * only when the share may act on this quote. It takes the row `for update` itself and reads it again,
 * so it ends nothing that is no longer being changed: then it writes nothing and announces nothing.
 * The quote awaits the customer again on its unchanged revision. No history entry, no notification.
 */
export function makeEndChangeRequestCommand(input: EndChangeRequestInput): Command<{ quote: QuoteRequest; ended: boolean }> {
  return {
    action: 'quote_request.end_change_request',
    objectType: 'quote_request',
    objectId: input.quoteRequestId,
    run: async ({ em }) => {
      const quote = await em.findOne(
        QuoteRequest,
        { id: input.quoteRequestId },
        { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
      );
      if (!quote || !isBeingChanged(quote)) {
        if (!quote) throw new Error(`quote_request.end_change_request: ${input.quoteRequestId} is not readable on the share's transaction.`);
        return { result: { quote, ended: false }, skipAudit: true };
      }
      const before = { changeRequestNumber: quote.changeRequestNumber, version: quote.version };
      quote.changeRequestedAt = null;
      quote.awaitingCustomerRevisionAcceptance = true;
      quote.version += 1;
      await em.flush();
      return { result: { quote, ended: true }, before, after: { changeRequestNumber: quote.changeRequestNumber, version: quote.version } };
    },
    event: ({ quote, ended }) => {
      if (!ended) return undefined;
      const payload: RfqChangeAnsweredEvent = {
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        rfqId: quote.id,
        organizationId: quote.organizationId,
        changeRequestNumber: quote.changeRequestNumber,
        answeredByQuoteRequestId: input.answeredByQuoteRequestId,
      };
      return { eventName: RFQ_CHANGE_ANSWERED_EVENT, payload: payload as EventBase };
    },
  };
}
