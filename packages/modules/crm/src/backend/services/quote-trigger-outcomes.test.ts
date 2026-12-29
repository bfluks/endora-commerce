import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';
import { quoteTriggerOutcomeCommand, type QuoteTriggerOutcomeRow } from './quote-trigger-outcomes.js';

/**
 * `specs/209-quote-led-crm/` T062 — a quote trigger that moved nothing is in the Opportunity's
 * history only when an operator can act on it: a refused move (`skipped`, with the refusal's
 * code) or an Opportunity already closed (`ignored_closed`). `unmapped` is not shown, and a row
 * that was not written (already settled) records nothing.
 */

const OPP = '00000000-0000-4000-8000-0000000000b1';
const QUOTE = '00000000-0000-4000-8000-0000000000a1';

/** The Opportunity as the lock reads it, and the stage the trigger is mapped to. */
interface Held {
  readonly status: string;
  readonly closed: boolean;
  readonly mapped: string | null;
  /** A settled outcome of the same trigger (and occurrence) already on the Opportunity. */
  readonly settled?: boolean;
}

function emHolding(inserted: boolean, held: Held): EntityManager & { statements: string[] } {
  const statements: string[] = [];
  return {
    statements,
    execute: async (sql: string) => {
      statements.push(sql);
      if (/for update/.test(sql)) {
        return [{ status_code: held.status, closed_at: held.closed ? new Date() : null, closed_kind: held.closed ? 'won' : null }];
      }
      if (/from "crm_quote_trigger_mappings"/.test(sql)) return held.mapped ? [{ opportunity_status_code: held.mapped }] : [];
      if (/^\s*select "outcome", "target_status_code" from/.test(sql)) {
        return held.settled ? [{ outcome: 'applied', target_status_code: 'won' }] : [];
      }
      if (/^\s*insert/.test(sql)) return inserted ? [{ id: 'row' }] : [];
      return [];
    },
  } as unknown as EntityManager & { statements: string[] };
}

async function run(
  row: Partial<QuoteTriggerOutcomeRow> & Pick<QuoteTriggerOutcomeRow, 'outcome'>,
  inserted = true,
  held: Held = { status: 'won', closed: row.outcome === 'ignored_closed', mapped: row.outcome === 'unmapped' ? null : 'won' },
) {
  const command = quoteTriggerOutcomeCommand({
    opportunityId: OPP,
    quoteRequestId: QUOTE,
    triggerCode: 'accepted',
    targetStatusCode: 'won',
    ...row,
  });
  const em = emHolding(inserted, held);
  const outcome = await command.run({ em } as never);
  return Object.assign(outcome, { statements: em.statements });
}

describe('crm.quote_trigger.outcome — what the history is told', () => {
  it('audits a refused move with the trigger, the quote, the stage it aimed at and the refusal', async () => {
    const outcome = await run({ outcome: 'skipped', detail: 'CRM_INVALID_TRANSITION' });
    expect(outcome.skipAudit).toBeUndefined();
    expect(outcome.after).toEqual({
      triggerOutcome: 'skipped',
      triggerCode: 'accepted',
      triggerQuoteRequestId: QUOTE,
      triggerTargetStatus: 'won',
      triggerRefusal: 'CRM_INVALID_TRANSITION',
    });
  });

  it('audits a trigger that found the Opportunity closed', async () => {
    const outcome = await run({ outcome: 'ignored_closed', targetStatusCode: null });
    expect(outcome.after).toMatchObject({ triggerOutcome: 'ignored_closed', triggerRefusal: null });
  });

  it('records nothing for an unmapped trigger, an applied one, or a row already settled', async () => {
    const unmapped = await run({ outcome: 'unmapped', targetStatusCode: null });
    expect(unmapped).toMatchObject({ skipAudit: true, result: { written: true, outcome: 'unmapped' } });
    const applied = await run({ outcome: 'applied' });
    expect(applied).toMatchObject({ skipAudit: true, result: { written: true, outcome: 'applied' } });
    expect((await run({ outcome: 'ignored_closed' }, false)).skipAudit).toBe(true);
  });
});

/**
 * specs/225-quote-decline-reasons, research R-13 — the outcome is judged again under the Opportunity's lock, for every
 * trigger, so it cannot settle on a stale look.
 */
describe('crm.quote_trigger.outcome — judged again under the lock', () => {
  it('takes the Opportunity for update before it reads or writes an outcome', async () => {
    const { statements } = await run({ outcome: 'unmapped', targetStatusCode: null }, true, { status: 'new', closed: false, mapped: null });
    expect(statements[0]).toMatch(/from "crm_opportunities" where "id" = \? for update/);
    expect(statements.findIndex((sql) => /^\s*insert/.test(sql))).toBeGreaterThan(0);
  });

  it('an unmapped trigger that finds the Opportunity closed meanwhile is written and audited as ignored_closed', async () => {
    const outcome = await run({ outcome: 'unmapped', targetStatusCode: null }, true, { status: 'lost', closed: true, mapped: null });
    expect(outcome.result).toMatchObject({ written: true, outcome: 'ignored_closed', retry: false });
    expect(outcome.after).toMatchObject({ triggerOutcome: 'ignored_closed' });
  });

  it.each([
    ['already at the stage, the card moved away', { outcome: 'applied' as const }, { status: 'being_changed', closed: false, mapped: 'won' }],
    ['unmapped, a mapping was added', { outcome: 'unmapped' as const, targetStatusCode: null }, { status: 'new', closed: false, mapped: 'won' }],
    ['closed, the Opportunity reopened', { outcome: 'ignored_closed' as const, targetStatusCode: null }, { status: 'new', closed: false, mapped: 'won' }],
    [
      'skipped, refused from a stage the card has left',
      { outcome: 'skipped' as const, detail: 'CRM_INVALID_TRANSITION', judgedFromStatusCode: 'shared' },
      { status: 'being_changed', closed: false, mapped: 'won' },
    ],
  ])('writes nothing and asks for a new evaluation when the look no longer holds: %s', async (_name, row, held) => {
    const outcome = await run(row, true, held);
    expect(outcome.result).toMatchObject({ written: false, retry: true });
    expect(outcome.statements.some((sql) => /^\s*insert/.test(sql))).toBe(false);
  });

  it.each([null, 1])('a refusal of a trigger settled meanwhile writes nothing (occurrence %s)', async (occurrence) => {
    const row = { outcome: 'skipped' as const, detail: 'CRM_INVALID_TRANSITION', judgedFromStatusCode: 'shared', occurrence };
    const settled = await run(row, true, { status: 'shared', closed: false, mapped: 'won', settled: true });
    expect(settled).toMatchObject({ skipAudit: true, result: { written: false, settled: true } });
    expect(settled.statements.some((sql) => /^\s*insert/.test(sql))).toBe(false);
  });

  it('a refusal judged from the stage the lock finds is written and audited', async () => {
    const outcome = await run(
      { outcome: 'skipped', detail: 'CRM_INVALID_TRANSITION', judgedFromStatusCode: 'shared' },
      true,
      { status: 'shared', closed: false, mapped: 'won' },
    );
    expect(outcome.result).toMatchObject({ written: true, outcome: 'skipped', retry: false });
    expect(outcome.after).toMatchObject({ triggerOutcome: 'skipped', triggerRefusal: 'CRM_INVALID_TRANSITION' });
  });
});
