import type { EntityManager } from '@mikro-orm/postgresql';
import {
  LANGUAGE_FALLBACK,
  type QuoteRequestRecord,
  type QuoteTriggerOutcome,
  type TranslationLanguage,
} from '@endora-commerce/contracts';
import type { CallerOptions, CommandBus } from '@endora-commerce/platform/commands';
import { HttpError } from '@endora-commerce/platform/http';
import { messageLanguageOf, type SettingsReadPort } from '@endora-commerce/platform/kernel';
import { CrmOpportunity } from '../entities/crm-opportunity.entity.js';
import { CrmQuoteOpportunity } from '../entities/crm-quote-opportunity.entity.js';
import { CrmQuoteTriggerMapping } from '../entities/crm-quote-trigger-mapping.entity.js';
import { isQuoteLedMode } from '../domain/quote-led-mode.js';
import { quoteTriggerSentence, quoteTriggerSentenceIn, type QuoteTriggerTranslate } from '../domain/quote-trigger-sentences.js';
import {
  changeTriggerOwedBy,
  isRepeatingQuoteTrigger,
  triggerReason,
  triggersOf,
  triggersOwedBy,
  type ChangeOccurrence,
  type ChangeQuoteFacts,
  type QuoteEventKind,
  type TriggerQuoteFacts,
  type TriggerReason,
} from '../domain/quote-triggers.js';
import { isClosedToOrderCausedMove, type OpportunityTransitionService } from './opportunity-transition-service.js';
import {
  QuoteTriggerAlreadySettled,
  QuoteTriggerOvertaken,
  changeTriggerOvertaken,
  quoteTriggerOutcomeCommand,
  repeatsLatestSkip,
  settledQuoteTriggerOutcome,
  type QuoteTriggerOutcomeRow,
} from './quote-trigger-outcomes.js';
import { quoteLedSystem } from './quote-led-system.js';

export interface QuoteTriggerServiceDeps {
  emFactory: () => EntityManager;
  commandBus: CommandBus;
  settings: Pick<SettingsReadPort, 'get'>;
  transitions: Pick<OpportunityTransitionService, 'apply'>;
  /** The platform default language's code, `null` when it cannot be read (English then). */
  defaultLanguage: () => Promise<string | null>;
  /** This module's bundle through `_i18n` — the reason sentence's wording (issue #2605). */
  translate: QuoteTriggerTranslate;
  /**
   * The quote's record as it is now, `null` when it cannot be read — what a change trigger asks
   * again under the Opportunity's lock (specs/225-quote-decline-reasons, research R-13).
   */
  readQuote?: (quoteRequestId: string, em: EntityManager) => Promise<TriggerQuoteRecord | null>;
  log: { error(context: Record<string, unknown>, message: string): void };
}

/** What a quote event hands the service: the quote's record, read after the event. */
export type TriggerQuoteRecord = Pick<
  QuoteRequestRecord,
  'id' | 'sharedWithCustomer' | 'sharedAt' | 'canceledBy' | 'cancellationReason'
> &
  Partial<
    Pick<
      QuoteRequestRecord,
      'status' | 'declineReason' | 'beingChanged' | 'changeRequestNumber' | 'awaitingCustomerRevisionAcceptance'
    >
  >;

/** What a change trigger answers: an outcome, or that a later or closing trigger overtook it. */
export type FiredQuoteTrigger = QuoteTriggerOutcome | { outcome: 'overtaken' };

/** The events after which the record may owe a change trigger. */
const CHANGE_EVENTS: ReadonlySet<QuoteEventKind> = new Set(['modified', 'change_requested', 'change_answered']);

/** How often a trigger is judged again when the Opportunity moved under it. */
const MAX_REJUDGEMENTS = 3;

export interface FireOptions {
  /** The quote's facts, for the lost reason (FR-044); absent for a registered trigger. */
  quote?: TriggerQuoteFacts;
  /** A reason the caller supplies (the command port); stored and published as is. */
  reason?: string | null;
  caller?: CallerOptions;
}

/**
 * Applies quote triggers to a quote's Opportunity (`specs/209-quote-led-crm/` FR-040 – FR-048,
 * research R-06). The rules, in order — each one that stops records why, except the first two,
 * which have no Opportunity to record against:
 *
 * 1. the mode is off → `mode_off`;
 * 2. no pair in state `created` for the quote → `no_pairing`;
 * 3. the trigger is settled on the Opportunity already → that outcome again, nothing written;
 * 4. the Opportunity is closed → `ignored_closed` (never reopened);
 * 5. no stage mapped → `unmapped`;
 * 6. the move refused by the graph or a guard → `skipped` with the refusal code;
 * 7. otherwise the move, with cause `quote_trigger`, in one Command with its `applied` row.
 */
export class QuoteTriggerService {
  constructor(private readonly deps: QuoteTriggerServiceDeps) {}

  /**
   * The triggers a quote event fires, applied in order (an approval may be `shared` then
   * `accepted`). The quote is read only once the mode is on and the quote is paired — from its
   * record, never from the event (`load`, `null` when it cannot be seen).
   */
  async onQuoteEvent(
    event: QuoteEventKind,
    quoteRequestId: string,
    load: () => Promise<TriggerQuoteRecord | null>,
  ): Promise<FiredQuoteTrigger[]> {
    if (!(await isQuoteLedMode(this.deps.settings))) return [];
    const pair = await this.#pair(quoteRequestId);
    if (!pair) return [];
    const quote = await load();
    if (!quote) return [];
    const facts = triggerFacts(quote);
    const outcomes: FiredQuoteTrigger[] = [];
    let sharedTriggerAt = pair.sharedTriggerAt ?? null;
    for (const trigger of triggersOf(event, facts, { sharedTriggerAt })) {
      const outcome = await this.fire(quote.id, trigger, { quote: facts });
      outcomes.push(outcome);
      if (trigger === 'shared') sharedTriggerAt = new Date();
    }
    // specs/225-quote-decline-reasons: the event only wakes the handler; the record says which change, if any, is owed.
    const change = CHANGE_EVENTS.has(event) ? changeOwedBy(quote) : null;
    if (change) outcomes.push(await this.fireChange(quote.id, change, { quote: facts }));
    return outcomes;
  }

  /**
   * The sweep's catch-up (research R-07): the triggers the quote's **record** owes, applied when
   * the Opportunity has no outcome for them — a handler the best-effort bus dropped. Only the
   * owed triggers after the last one already settled are applied, so a late `shared` never moves
   * an Opportunity back behind an `accepted` that was applied. R-06's rules apply as for an event.
   */
  async catchUp(
    quote: TriggerQuoteRecord & Pick<QuoteRequestRecord, 'status' | 'payerFixedAt'> & Partial<Pick<QuoteRequestRecord, 'approvedAt'>>,
  ): Promise<FiredQuoteTrigger[]> {
    if (!(await isQuoteLedMode(this.deps.settings))) return [];
    const pair = await this.#pair(quote.id);
    if (!pair?.opportunityId) return [];
    const facts = triggerFacts(quote);
    // A change is owed only by an open quote, a closing trigger only by a closed one: never both.
    const change = changeOwedBy(quote);
    const owed: Array<{ trigger: string; occurrence: number | null }> = [
      ...triggersOwedBy({
        ...facts,
        status: quote.status,
        payerFixedAt: quote.payerFixedAt ?? null,
        approvedAt: quote.approvedAt ?? null,
      }).map((trigger) => ({ trigger, occurrence: null })),
      ...(change ? [change] : []),
    ];
    const em = this.deps.emFactory();
    let from = 0;
    for (let index = 0; index < owed.length; index += 1) {
      const { trigger, occurrence } = owed[index]!;
      if (await settledQuoteTriggerOutcome(em, pair.opportunityId, trigger, occurrence)) from = index + 1;
    }
    const outcomes: FiredQuoteTrigger[] = [];
    for (const { trigger, occurrence } of owed.slice(from)) {
      outcomes.push(
        occurrence === null
          ? await this.fire(quote.id, trigger, { quote: facts })
          : await this.fireChange(quote.id, { trigger: trigger as ChangeOccurrence['trigger'], occurrence }, { quote: facts }),
      );
    }
    return outcomes;
  }

  async fire(quoteRequestId: string, trigger: string, options: FireOptions = {}): Promise<QuoteTriggerOutcome> {
    if (isRepeatingQuoteTrigger(trigger)) throw new Error(`"${trigger}" repeats: it is fired with its occurrence (fireChange).`);
    return this.#judged(quoteRequestId, trigger, null, options) as Promise<QuoteTriggerOutcome>;
  }

  /**
   * One occurrence of a change trigger (specs/225-quote-decline-reasons, research R-13). Besides R-06's rules it is
   * stale — `overtaken`, nothing written — when a closing trigger, a later change request or, for
   * a request, its answer has settled, or when the quote's record no longer owes it; both are
   * asked again under the Opportunity's lock.
   */
  async fireChange(quoteRequestId: string, change: ChangeOccurrence, options: FireOptions = {}): Promise<FiredQuoteTrigger> {
    const readQuote = this.deps.readQuote;
    if (!readQuote) throw new Error('crm: a change trigger needs readQuote to ask its quote again.');
    const stillOwed = async (em: EntityManager): Promise<boolean> => {
      const quote = await readQuote(quoteRequestId, em);
      const owed = quote ? changeOwedBy(quote) : null;
      return owed?.trigger === change.trigger && owed.occurrence === change.occurrence;
    };
    return this.#judged(quoteRequestId, change.trigger, { ...change, stillOwed }, options);
  }

  async #judged(
    quoteRequestId: string,
    trigger: string,
    change: (ChangeOccurrence & { stillOwed: (em: EntityManager) => Promise<boolean> }) | null,
    options: FireOptions,
  ): Promise<FiredQuoteTrigger> {
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await this.#fire(quoteRequestId, trigger, change, options);
      if (outcome !== 'retry') return outcome;
      if (attempt >= MAX_REJUDGEMENTS) {
        throw new Error(`crm: quote trigger "${trigger}" of quote ${quoteRequestId} found its opportunity moving on every look`);
      }
    }
  }

  async #fire(
    quoteRequestId: string,
    trigger: string,
    change: (ChangeOccurrence & { stillOwed: (em: EntityManager) => Promise<boolean> }) | null,
    options: FireOptions,
  ): Promise<FiredQuoteTrigger | 'retry'> {
    if (!(await isQuoteLedMode(this.deps.settings))) return { outcome: 'mode_off' };
    const pair = await this.#pair(quoteRequestId);
    if (!pair?.opportunityId) return { outcome: 'no_pairing' };
    const em = this.deps.emFactory();
    const opportunity = await em.findOne(CrmOpportunity, { id: pair.opportunityId });
    if (!opportunity) return { outcome: 'no_pairing' };
    const opportunityId = opportunity.id;
    const occurrence = change?.occurrence ?? null;

    const settled = await settledQuoteTriggerOutcome(em, opportunityId, trigger, occurrence);
    if (settled) return asOutcome(opportunityId, settled.outcome, settled.targetStatusCode);
    if (change && (await changeTriggerOvertaken(em, opportunityId, { trigger: change.trigger, occurrence: change.occurrence }))) {
      return { outcome: 'overtaken' };
    }

    const row = (outcome: QuoteTriggerOutcomeRow['outcome'], targetStatusCode: string | null, detail?: string) =>
      this.#record({
        opportunityId,
        quoteRequestId,
        triggerCode: trigger,
        outcome,
        targetStatusCode,
        detail: detail ?? null,
        occurrence,
        judgedFromStatusCode: opportunity.statusCode,
      });

    if (opportunity.closedAt || opportunity.closedKind) return row('ignored_closed', null);
    const mapping = await em.findOne(CrmQuoteTriggerMapping, { triggerCode: trigger });
    if (!mapping) return row('unmapped', null);
    const to = mapping.opportunityStatusCode;
    // Already at the mapped stage: settled, with nothing to move.
    if (opportunity.statusCode === to) return row('applied', to);

    const reason = await this.#reason(trigger, options);
    try {
      await this.deps.transitions.apply(
        opportunityId,
        to,
        {
          cause: 'quote_trigger',
          reason: reason.published,
          quoteTrigger: {
            quoteRequestId,
            trigger,
            storedReason: reason.stored,
            storedReasonIsSentence: reason.storedSentence,
            reasonKind: reason.kind,
            ...(change ? { occurrence, stillOwed: change.stillOwed } : {}),
          },
          caller: options.caller,
        },
        quoteLedSystem,
      );
      return { outcome: 'applied', opportunityId, to };
    } catch (error) {
      if (error instanceof QuoteTriggerAlreadySettled) {
        const now = await settledQuoteTriggerOutcome(this.deps.emFactory(), opportunityId, trigger, occurrence);
        return now ? asOutcome(opportunityId, now.outcome, now.targetStatusCode) : { outcome: 'no_pairing' };
      }
      if (error instanceof QuoteTriggerOvertaken) return { outcome: 'overtaken' };
      if (isClosedToOrderCausedMove(error)) return row('ignored_closed', null);
      if (error instanceof HttpError && error.code && error.statusCode < 500) {
        // The same refusal as last time (the catch-up asks again every tick): nothing new to record.
        if (await repeatsLatestSkip(this.deps.emFactory(), opportunityId, trigger, to, error.code, occurrence)) {
          // Unlocked, unlike the comparison `#record` makes: a move still uncommitted now is left to the catch-up.
          const now = await this.deps.emFactory().findOne(CrmOpportunity, { id: opportunityId });
          if (now && now.statusCode !== opportunity.statusCode) return 'retry';
          return { outcome: 'skipped', opportunityId, code: error.code };
        }
        this.deps.log.error(
          { err: error, opportunityId, quoteRequestId, trigger, to, code: error.code, details: error.details },
          'crm: a quote trigger’s move was refused; recorded as skipped',
        );
        return row('skipped', to, error.code);
      }
      throw error;
    }
  }

  async #pair(quoteRequestId: string): Promise<CrmQuoteOpportunity | null> {
    const pair = await this.deps.emFactory().findOne(CrmQuoteOpportunity, { quoteRequestId });
    return pair && pair.state === 'created' && pair.opportunityId ? pair : null;
  }

  async #record(row: QuoteTriggerOutcomeRow): Promise<FiredQuoteTrigger | 'retry'> {
    const recorded = await this.deps.commandBus.run(quoteTriggerOutcomeCommand(row));
    if (recorded.retry) return 'retry';
    if (recorded.overtaken) return { outcome: 'overtaken' };
    if (!recorded.written) {
      const settled = await settledQuoteTriggerOutcome(this.deps.emFactory(), row.opportunityId, row.triggerCode, row.occurrence ?? null);
      if (settled) return asOutcome(row.opportunityId, settled.outcome, settled.targetStatusCode);
    }
    return asOutcome(row.opportunityId, recorded.outcome, recorded.targetStatusCode, row.detail ?? undefined);
  }


  async #reason(trigger: string, options: FireOptions): Promise<TriggerReason> {
    const supplied = options.reason?.trim() ? options.reason.trim() : null;
    // The default language's translation language while it is enabled, else English (#2605).
    let language: TranslationLanguage = LANGUAGE_FALLBACK;
    try {
      language = messageLanguageOf(await this.deps.defaultLanguage());
    } catch (error) {
      this.deps.log.error({ err: error, trigger }, 'crm: the default language could not be read; English sentence used');
    }
    let sentence: string | null;
    try {
      sentence = await quoteTriggerSentenceIn(trigger, language, this.deps.translate);
    } catch (error) {
      this.deps.log.error({ err: error, trigger, language }, 'crm: the reason sentence could not be translated; built-in sentence used');
      sentence = quoteTriggerSentence(trigger, language);
    }
    // SEC-1 = A: a rejection's text is never published, whoever supplies it.
    if (supplied !== null && trigger === 'rejected') {
      return { stored: supplied, storedSentence: false, published: null, kind: 'customer_rejection' };
    }
    if (supplied !== null) return { stored: supplied, storedSentence: false, published: supplied, kind: 'trigger' };
    if (!options.quote) {
      return { stored: sentence, storedSentence: sentence !== null, published: sentence, kind: 'trigger' };
    }
    return triggerReason(trigger, options.quote, sentence, language);
  }
}

/** The facts the derivation reads, from the quote's record. */
export function triggerFacts(quote: TriggerQuoteRecord): TriggerQuoteFacts {
  return {
    sharedWithCustomer: quote.sharedWithCustomer,
    sharedAt: quote.sharedAt ?? null,
    canceledBy: quote.canceledBy ?? null,
    cancellationReason: quote.cancellationReason ?? null,
    declineReason: quote.declineReason ?? null,
  };
}

/** The change the record owes; a record without the specs/225-quote-decline-reasons fields owes none. */
function changeOwedBy(quote: TriggerQuoteRecord): ChangeOccurrence | null {
  if (quote.status === undefined) return null;
  const facts: ChangeQuoteFacts = {
    status: quote.status,
    beingChanged: quote.beingChanged ?? false,
    changeRequestNumber: quote.changeRequestNumber ?? 0,
    awaitingCustomerRevisionAcceptance: quote.awaitingCustomerRevisionAcceptance ?? false,
  };
  return changeTriggerOwedBy(facts);
}

function asOutcome(
  opportunityId: string,
  outcome: QuoteTriggerOutcomeRow['outcome'],
  to: string | null,
  code?: string,
): QuoteTriggerOutcome {
  switch (outcome) {
    case 'applied':
      return { outcome, opportunityId, to: to ?? '' };
    case 'skipped':
      return { outcome, opportunityId, code: code ?? 'refused' };
    default:
      return { outcome };
  }
}
