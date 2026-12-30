import type { EntityManager } from '@mikro-orm/postgresql';
import type { Command } from '@endora-commerce/platform/commands';
import type { CrmQuoteTriggerOutcomeKind } from '../entities/crm-quote-trigger-outcome.entity.js';
import { CLOSING_QUOTE_TRIGGERS, overtakes, type ChangeOccurrence, type RepeatingQuoteTrigger } from '../domain/quote-triggers.js';

/**
 * One row of `crm_quote_trigger_outcomes` (`specs/209-quote-led-crm/` research R-06): what one
 * quote trigger did to the quote's Opportunity. The rows are the trigger's own record; the
 * Command that writes one is audited only for an outcome the Opportunity's history shows.
 */
export interface QuoteTriggerOutcomeRow {
  readonly opportunityId: string;
  readonly quoteRequestId: string;
  readonly triggerCode: string;
  readonly outcome: CrmQuoteTriggerOutcomeKind;
  readonly targetStatusCode: string | null;
  /** The refusal code, exactly when `outcome` is `skipped`. */
  readonly detail?: string | null;
  /**
   * The change request number of a repeating trigger (specs/225-quote-decline-reasons, research R-13): its row goes to
   * `crm_quote_change_outcomes`. Absent for every other trigger.
   */
  readonly occurrence?: number | null;
  /**
   * For a `skipped` row: the stage the refusal was judged from. Not stored — the Command compares it
   * with the locked stage, since a refusal from a stage the Opportunity has since left says nothing.
   */
  readonly judgedFromStatusCode?: string | null;
}

/**
 * Writes `row` inside the caller's transaction. A settled row (anything but `skipped`) is at most
 * one per trigger per Opportunity — per occurrence for a repeating trigger — so a second answers
 * `false` and writes nothing: the trigger was handled already. A settled `shared` also claims the
 * pair's `shared_trigger_at`, so the first response fires once (Q9).
 */
export async function writeQuoteTriggerOutcome(em: EntityManager, row: QuoteTriggerOutcomeRow): Promise<boolean> {
  const settled = row.outcome !== 'skipped';
  const detail = row.outcome === 'skipped' ? skippedDetail(row.detail) : null;
  const occurrence = row.occurrence ?? null;
  const inserted =
    occurrence === null
      ? await em.execute<Array<{ id: string }>>(
          `insert into "crm_quote_trigger_outcomes"
             ("id", "opportunity_id", "quote_request_id", "trigger_code", "target_status_code", "outcome", "detail",
              "occurred_at")
           values (gen_random_uuid(), ?, ?, ?, ?, ?, ?, now())
           ${settled ? `on conflict ("opportunity_id", "trigger_code") where "outcome" <> 'skipped' do nothing` : ''}
           returning "id"`,
          [row.opportunityId, row.quoteRequestId, row.triggerCode, row.targetStatusCode, row.outcome, detail],
        )
      : await em.execute<Array<{ id: string }>>(
          `insert into "crm_quote_change_outcomes"
             ("id", "opportunity_id", "quote_request_id", "trigger_code", "occurrence", "target_status_code", "outcome",
              "detail", "occurred_at")
           values (gen_random_uuid(), ?, ?, ?, ?, ?, ?, ?, now())
           ${settled ? `on conflict ("opportunity_id", "trigger_code", "occurrence") where "outcome" <> 'skipped' do nothing` : ''}
           returning "id"`,
          [row.opportunityId, row.quoteRequestId, row.triggerCode, occurrence, row.targetStatusCode, row.outcome, detail],
        );
  if (inserted.length === 0) return false;
  if (settled && row.triggerCode === 'shared') {
    await em.execute(
      `update "crm_quote_opportunities" set "shared_trigger_at" = now(), "updated_at" = now()
        where "quote_request_id" = ? and "shared_trigger_at" is null`,
      [row.quoteRequestId],
    );
  }
  return true;
}

/** What {@link quoteTriggerOutcomeCommand} did. */
export interface RecordedQuoteTriggerOutcome {
  readonly written: boolean;
  /** The outcome as judged under the lock; it may differ from the one asked for. */
  readonly outcome: CrmQuoteTriggerOutcomeKind;
  readonly targetStatusCode: string | null;
  /** The trigger was settled already, or a later one overtook it: nothing written. */
  readonly settled: boolean;
  readonly overtaken: boolean;
  /** The Opportunity left the stage the caller judged by, or its mapping changed: evaluate again. */
  readonly retry: boolean;
}

/**
 * `crm.quote_trigger.outcome` — one outcome that moved nothing.
 *
 * Takes the Opportunity `for update`, for every trigger, and judges again under that lock
 * (specs/225-quote-decline-reasons, research R-13): settled already or overtaken → nothing; closed → `ignored_closed`; an
 * `unmapped`, an *already at the stage* or a refusal judged from a stage left since → `retry`. Without the lock an
 * outcome could settle between another trigger's check and its move.
 *
 * Audited — and so in the Opportunity's history — only when the quote moved on and its
 * Opportunity did not, for a reason an operator can act on (`specs/209-quote-led-crm/` T062):
 * the move was refused (`skipped`, with the refusal's code) or the Opportunity was already
 * closed (`ignored_closed`). An `unmapped` trigger is the configuration working as set, and is
 * not shown; a row not written records nothing.
 */
export function quoteTriggerOutcomeCommand(row: QuoteTriggerOutcomeRow): Command<RecordedQuoteTriggerOutcome> {
  return {
    action: 'crm.quote_trigger.outcome',
    objectType: 'crm_opportunity',
    objectId: row.opportunityId,
    run: async ({ em }) => {
      const nothing = (flags: Partial<RecordedQuoteTriggerOutcome>) => ({
        result: { written: false, outcome: row.outcome, targetStatusCode: row.targetStatusCode, settled: false, overtaken: false, retry: false, ...flags },
        skipAudit: true as const,
      });
      const [opportunity] = await em.execute<Array<{ status_code: string; closed_at: Date | null; closed_kind: string | null }>>(
        `select "status_code", "closed_at", "closed_kind" from "crm_opportunities" where "id" = ? for update`,
        [row.opportunityId],
      );
      if (!opportunity) return nothing({ settled: true });
      const occurrence = row.occurrence ?? null;
      if (await settledQuoteTriggerOutcome(em, row.opportunityId, row.triggerCode, occurrence)) return nothing({ settled: true });
      if (
        occurrence !== null &&
        (await changeTriggerOvertaken(em, row.opportunityId, { trigger: row.triggerCode as RepeatingQuoteTrigger, occurrence }))
      ) {
        return nothing({ overtaken: true });
      }

      let judged: QuoteTriggerOutcomeRow = row;
      const closed = opportunity.closed_at !== null || opportunity.closed_kind !== null;
      if (closed && row.outcome !== 'ignored_closed') {
        judged = { ...row, outcome: 'ignored_closed', targetStatusCode: null, detail: null };
      } else if (!closed && row.outcome === 'ignored_closed') {
        return nothing({ retry: true });
      } else if (!closed && (row.outcome === 'unmapped' || row.outcome === 'applied')) {
        const [mapping] = await em.execute<Array<{ opportunity_status_code: string }>>(
          `select "opportunity_status_code" from "crm_quote_trigger_mappings" where "trigger_code" = ?`,
          [row.triggerCode],
        );
        const target = mapping?.opportunity_status_code ?? null;
        const stillHolds = row.outcome === 'unmapped' ? target === null : target === row.targetStatusCode && opportunity.status_code === target;
        if (!stillHolds) return nothing({ retry: true });
      } else if (!closed && row.outcome === 'skipped' && row.judgedFromStatusCode && row.judgedFromStatusCode !== opportunity.status_code) {
        return nothing({ retry: true });
      }

      const written = await writeQuoteTriggerOutcome(em, judged);
      const recorded: RecordedQuoteTriggerOutcome = {
        written,
        outcome: judged.outcome,
        targetStatusCode: judged.targetStatusCode,
        settled: !written,
        overtaken: false,
        retry: false,
      };
      if (!written || (judged.outcome !== 'skipped' && judged.outcome !== 'ignored_closed')) {
        return { result: recorded, skipAudit: true };
      }
      return {
        result: recorded,
        after: {
          triggerOutcome: judged.outcome,
          triggerCode: judged.triggerCode,
          triggerQuoteRequestId: judged.quoteRequestId,
          triggerTargetStatus: judged.targetStatusCode,
          triggerRefusal: judged.outcome === 'skipped' ? skippedDetail(judged.detail) : null,
        },
      };
    },
  };
}

/**
 * Whether a settled outcome on the Opportunity overtakes `fire` ({@link overtakes}): a closing
 * trigger in `crm_quote_trigger_outcomes`, or a later change in `crm_quote_change_outcomes`. Both
 * reads are index conditions on the tables' partial unique indexes.
 */
export async function changeTriggerOvertaken(em: EntityManager, opportunityId: string, fire: ChangeOccurrence): Promise<boolean> {
  const closing = CLOSING_QUOTE_TRIGGERS.map((trigger) => `'${trigger}'`).join(', ');
  const rows = await em.execute<Array<{ trigger_code: string; occurrence: number | null }>>(
    `select "trigger_code", null::integer as "occurrence" from "crm_quote_trigger_outcomes"
      where "opportunity_id" = ? and "outcome" <> 'skipped' and "trigger_code" in (${closing})
     union all
     select "trigger_code", "occurrence" from "crm_quote_change_outcomes"
      where "opportunity_id" = ? and "outcome" <> 'skipped' and "occurrence" >= ?`,
    [opportunityId, opportunityId, fire.occurrence],
  );
  return rows.some((row) => overtakes(fire, { triggerCode: row.trigger_code, occurrence: row.occurrence === null ? null : Number(row.occurrence) }));
}

/** The settled outcome a trigger — at `occurrence`, for a repeating one — already has on the Opportunity, if any. */
export async function settledQuoteTriggerOutcome(
  em: EntityManager,
  opportunityId: string,
  triggerCode: string,
  occurrence: number | null = null,
): Promise<{ outcome: CrmQuoteTriggerOutcomeKind; targetStatusCode: string | null } | null> {
  const rows = await em.execute<Array<{ outcome: CrmQuoteTriggerOutcomeKind; target_status_code: string | null }>>(
    occurrence === null
      ? `select "outcome", "target_status_code" from "crm_quote_trigger_outcomes"
          where "opportunity_id" = ? and "trigger_code" = ? and "outcome" <> 'skipped' limit 1`
      : `select "outcome", "target_status_code" from "crm_quote_change_outcomes"
          where "opportunity_id" = ? and "trigger_code" = ? and "occurrence" = ? and "outcome" <> 'skipped' limit 1`,
    occurrence === null ? [opportunityId, triggerCode] : [opportunityId, triggerCode, occurrence],
  );
  const row = rows[0];
  return row ? { outcome: row.outcome, targetStatusCode: row.target_status_code } : null;
}

/**
 * Whether the trigger's **latest** outcome on the Opportunity — at `occurrence`, for a repeating
 * one — is already this very refusal: a `skipped` row with the same stage and code. A refusal
 * repeated by the sweep's catch-up (or a caller firing again) is then the same fact, not a new
 * one: no row, no log, no history entry. The refusal of a later change request is a new fact.
 */
export async function repeatsLatestSkip(
  em: EntityManager,
  opportunityId: string,
  triggerCode: string,
  targetStatusCode: string,
  detail: string,
  occurrence: number | null = null,
): Promise<boolean> {
  const rows = await em.execute<Array<{ outcome: CrmQuoteTriggerOutcomeKind; target_status_code: string | null; detail: string | null }>>(
    occurrence === null
      ? `select "outcome", "target_status_code", "detail" from "crm_quote_trigger_outcomes"
          where "opportunity_id" = ? and "trigger_code" = ?
          order by "occurred_at" desc, "id" desc limit 1`
      : `select "outcome", "target_status_code", "detail" from "crm_quote_change_outcomes"
          where "opportunity_id" = ? and "trigger_code" = ? and "occurrence" = ?
          order by "occurred_at" desc, "id" desc limit 1`,
    occurrence === null ? [opportunityId, triggerCode] : [opportunityId, triggerCode, occurrence],
  );
  const latest = rows[0];
  return (
    latest?.outcome === 'skipped' &&
    latest.target_status_code === targetStatusCode &&
    latest.detail === skippedDetail(detail)
  );
}

/** The refusal code as a `skipped` row stores it. */
function skippedDetail(detail: string | null | undefined): string {
  return (detail ?? 'refused').slice(0, 64);
}

/** A change trigger found stale under the lock: a later or closing trigger settled, or the quote moved on. */
export class QuoteTriggerOvertaken extends Error {
  constructor(readonly triggerCode: string) {
    super(`Quote trigger "${triggerCode}" was overtaken on this opportunity.`);
    this.name = 'QuoteTriggerOvertaken';
  }
}

/** Thrown inside the transition Command when the trigger was settled meanwhile: nothing commits. */
export class QuoteTriggerAlreadySettled extends Error {
  constructor(readonly triggerCode: string) {
    super(`Quote trigger "${triggerCode}" was settled on this opportunity already.`);
    this.name = 'QuoteTriggerAlreadySettled';
  }
}
