import {
  adminApproveQuoteRequestSchema,
  adminAssignQuoteRequestSchema,
  adminCancelQuoteRequestSchema,
  adminCreateQuoteRequestSchema,
  adminPatchQuoteRequestSchema,
  aggregateCommandSourceSchema,
  ERROR_CODES,
  quoteRequestPdfSendRequestSchema,
  uuidSchema,
  type AdminApproveQuoteRequest,
  type AdminCreateQuoteRequest,
  type AdminPatchQuoteRequest,
  type AggregateCommandOptions,
  type CustomFieldMerge,
  type QuoteRequestCommandPort,
  type QuoteRequestPdfSendRequest,
  type QuoteRequestPdfSendResult,
  type QuoteRequestRecord,
} from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';
import {
  makeApproveQuoteRequestCommand,
  makeAssignQuoteRequestCommand,
  makeCancelQuoteRequestCommand,
  makeCreateOnBehalfCommand,
  makeModifyQuoteRequestCommand,
  makeSetQuoteRequestCustomFieldValuesCommand,
  type QuoteRequestOperator,
} from '../commands/quote-request-admin-commands.js';
import type { QuoteRequestDocumentService } from '../document/document-service.js';
import type { QuoteRequest } from '../entities/quote-request.entity.js';
import type { DeclineReasonDirectory } from './decline-reason-names.js';
import { toQuoteRequestRecord } from './quote-request-read-port.js';
import type { RfqAdminService } from './rfq-admin-service.js';

/**
 * `quoteRequestCommandPort` (issue #1824, `specs/186-aggregate-ports/` US5) —
 * the QuoteRequest aggregate's write port. The contract and its refusals are
 * `QuoteRequestCommandPort` in `@endora-commerce/contracts`.
 *
 * **It checks no permission.** The caller is the gate. Each method parses its
 * input with the admin route's schema, builds the Command from the factory the
 * route's service builds it from (`commands/quote-request-admin-commands.ts`)
 * and runs it through `RfqAdminService.runWrite` — the route's own runner, which
 * also wakes the notification delivery after the commit of a write that
 * records notifications — so the audit entry, the history, the notifications
 * and the event cannot differ between the two.
 * `sendDocument` is the quote PDF route's `QuoteRequestDocumentService.send`.
 *
 * `specs/192-quote-request-draft-share/` (owner decision 2026-11-26) — a quote
 * `create` makes starts unshared, as the admin route's does: nothing is
 * recorded for its customer and no delivery is woken, and `update` and
 * `cancel` of an unshared quote tell the customer nothing. There is no
 * `share`: an operator shares the quote in the Admin UI.
 *
 * The operator the history names is the ambient one: the administrator of the
 * tenant context, with the label the admin routes show, else the system
 * (`'System'`, as the order-completion reactor and the carry receiver write).
 *
 * Spec 202 (FR-095, research R-25 decision 1) — every method resolves that
 * operator as its **first** statement, before it parses its input: a customer
 * context is refused `403 FORBIDDEN` there (`command-port-operator.ts`), so it
 * learns nothing — not even whether its input was well formed.
 */

export interface QuoteRequestCommandServiceDeps {
  /** The admin service, read per call: the module handle builds it when the module composes. */
  readonly admin: () => Pick<RfqAdminService, 'commandDeps' | 'runWrite'>;
  readonly documents: () => Pick<QuoteRequestDocumentService, 'send'>;
  /** Who the ambient tenant context says is writing. Throws with no tenant context. */
  readonly operator: () => Promise<QuoteRequestOperator>;
  /**
   * `specs/225-quote-decline-reasons/` (events-and-ports.md §2) — the decline reasons of `ids`, from
   * the live list, archived ones included: what a *Canceled* quote's record carries.
   */
  readonly declineReasons: (ids: readonly (string | null | undefined)[]) => Promise<DeclineReasonDirectory>;
  /**
   * Who closed the quote of `id` by its latest `canceled` history entry, as the read port answers a
   * *Canceled* quote whose `canceled_by` a release before `specs/225-quote-decline-reasons/` left
   * null; `null` when it names nobody.
   */
  readonly closerFromHistory: (id: string) => Promise<'customer' | 'admin' | null>;
}

/** `assign`'s input: the route's body, where a `null` id clears the assignee. */
const assignInputSchema = adminAssignQuoteRequestSchema.extend({ adminUserId: uuidSchema.nullable() });

export class QuoteRequestCommandService implements QuoteRequestCommandPort {
  constructor(private readonly deps: QuoteRequestCommandServiceDeps) {}

  async create(input: AdminCreateQuoteRequest, options: AggregateCommandOptions = {}): Promise<QuoteRequestRecord> {
    const operator = await this.deps.operator();
    const body = adminCreateQuoteRequestSchema.parse(input);
    const write = this.#options(operator, options);
    const admin = this.deps.admin();
    // `specs/192-quote-request-draft-share/` (FR-005) — unshared, nothing recorded for the customer: no kick.
    // `specs/199-quote-request-parties/` FR-016 (PQ-2 = B) — the port's caller kind: several payer
    // links and no payer named give a draft with an empty payer, which the share then refuses
    // until an operator picks one. Set here, on the Command's input, not on the public options.
    const rfq = await admin.runWrite(makeCreateOnBehalfCommand(admin.commandDeps, { ...write, body, allowEmptyPayer: true }), {
      notifies: false,
    });
    return this.#record(rfq);
  }

  async update(
    id: string,
    patch: AdminPatchQuoteRequest,
    options: AggregateCommandOptions = {},
  ): Promise<QuoteRequestRecord> {
    const operator = await this.deps.operator();
    const body = adminPatchQuoteRequestSchema.parse(patch);
    const write = this.#options(operator, options);
    const admin = this.deps.admin();
    const rfq = await admin.runWrite(
      makeModifyQuoteRequestCommand(admin.commandDeps, { ...write, quoteRequestId: id, body }),
      { notifies: true },
    );
    return this.#record(rfq);
  }

  async setCustomFieldValues(
    id: string,
    merge: CustomFieldMerge,
    options: AggregateCommandOptions = {},
  ): Promise<QuoteRequestRecord> {
    const operator = await this.deps.operator();
    const write = this.#options(operator, options);
    const admin = this.deps.admin();
    const rfq = await admin.runWrite(
      makeSetQuoteRequestCustomFieldValuesCommand({
        ...write,
        quoteRequestId: id,
        merge,
        salesRepAssignment: admin.commandDeps.salesRepAssignment,
        quoteVisibility: admin.commandDeps.quoteVisibility,
      }),
      { notifies: false },
    );
    return this.#record(rfq);
  }

  async assign(
    id: string,
    input: { adminUserId: string | null },
    options: AggregateCommandOptions = {},
  ): Promise<QuoteRequestRecord> {
    const operator = await this.deps.operator();
    const { adminUserId } = assignInputSchema.parse(input);
    const write = this.#options(operator, options);
    const admin = this.deps.admin();
    const rfq = await admin.runWrite(
      makeAssignQuoteRequestCommand(admin.commandDeps, { ...write, quoteRequestId: id, adminUserId }),
      { notifies: false },
    );
    return this.#record(rfq);
  }

  async approve(
    id: string,
    input: AdminApproveQuoteRequest,
    options: AggregateCommandOptions = {},
  ): Promise<QuoteRequestRecord> {
    const operator = await this.deps.operator();
    const { note } = adminApproveQuoteRequestSchema.parse(input ?? {});
    const write = this.#options(operator, options);
    const admin = this.deps.admin();
    const rfq = await admin.runWrite(
      makeApproveQuoteRequestCommand(admin.commandDeps, { ...write, quoteRequestId: id, note }),
      { notifies: true },
    );
    return this.#record(rfq);
  }

  /**
   * `specs/225-quote-decline-reasons/` (FR-015, DR-5) — another module's cancel may name a reason
   * and is never refused for lacking one; a named one that is unknown or archived is refused.
   */
  async cancel(
    id: string,
    input: { reason: string | null; reasonCode?: string | null },
    options: AggregateCommandOptions = {},
  ): Promise<QuoteRequestRecord> {
    const operator = await this.deps.operator();
    const { reason, reasonCode } = adminCancelQuoteRequestSchema.parse({
      reason: input?.reason ?? undefined,
      reasonCode: input?.reasonCode ?? undefined,
    });
    const write = this.#options(operator, options);
    const admin = this.deps.admin();
    const rfq = await admin.runWrite(
      makeCancelQuoteRequestCommand(admin.commandDeps, {
        ...write,
        quoteRequestId: id,
        reason,
        reasonCode: reasonCode ?? null,
        requireDeclineReason: false,
      }),
      { notifies: true },
    );
    return this.#record(rfq);
  }

  async sendDocument(
    id: string,
    input: QuoteRequestPdfSendRequest,
    options: AggregateCommandOptions = {},
  ): Promise<QuoteRequestPdfSendResult> {
    const operator = await this.deps.operator();
    const body = quoteRequestPdfSendRequestSchema.parse(input);
    // Sending never touches the offer: no version to compare.
    const { source, extensions } = this.#options(operator, options);
    return this.deps.documents().send(operator, id, body, { source, extensions });
  }

  /**
   * The record a write answers: a *Canceled* quote's with its decline reason, `null` for none, and its
   * closer — read from history only for a quote whose column a release before
   * `specs/225-quote-decline-reasons/` left null.
   */
  async #record(rfq: QuoteRequest): Promise<QuoteRequestRecord> {
    if (rfq.status !== 'Canceled') return toQuoteRequestRecord(rfq);
    const reasons = await this.deps.declineReasons([rfq.declineReasonId]);
    const closer = rfq.canceledAt != null && rfq.canceledBy == null ? await this.deps.closerFromHistory(rfq.id) : undefined;
    return toQuoteRequestRecord(rfq, closer, reasons.recordById(rfq.declineReasonId));
  }

  /**
   * The options as the Commands take them, with the operator the method
   * resolved first. An invalid `source` is refused before anything is read or
   * written — but after the caller is decided (spec 202 FR-095).
   */
  #options(
    operator: QuoteRequestOperator,
    options: AggregateCommandOptions,
  ): {
    operator: QuoteRequestOperator;
    expectedVersion: number | null;
    source: string | undefined;
    extensions: Readonly<Record<string, unknown>> | undefined;
  } {
    if (options.source !== undefined && !aggregateCommandSourceSchema.safeParse(options.source).success) {
      throw new HttpError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        'source must be a lower-case code of at most 64 characters.',
        [{ path: 'source', issue: 'invalid_format' }],
      );
    }
    return {
      operator,
      expectedVersion: options.expectedVersion ?? null,
      source: options.source,
      extensions: options.extensions,
    };
  }
}
