import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from '@mikro-orm/postgresql';
import type { MergeStepInput } from '@endora-commerce/contracts';
import type { CommandContext } from '@endora-commerce/platform/commands';
import { makeQuoteRequestMergeReassignCommand, quoteRequestMergeCounts } from './quote-request-merge-reassign.command.js';

/**
 * `specs/194-quote-request-parties/` T011 (FR-015) — an Organization merge
 * carries a quote's payer from the merged Organization to the survivor, as it
 * carries the branch. Exercised without a database: the statements the
 * `records` part issues, and the batch budget across its targets. The
 * integration twin is `backend/test/integration/quote_requests/organization-merge-participant.test.ts`.
 */
const SURVIVOR = '00000000-0000-4000-8000-0000000000a1';
const LOSER = '00000000-0000-4000-8000-0000000000b2';
const MERGE = '00000000-0000-4000-8000-0000000000c3';

function fakeEm(updated: Record<string, string[]>, counts: Record<string, number> = {}) {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const em = {
    execute: vi.fn(async (sql: string, params: unknown[]) => {
      statements.push({ sql, params });
      const target = Object.keys(updated).find((key) => sql.startsWith(`update "${key.split('.')[0]}" set "${key.split('.')[1]}"`));
      if (target) return updated[target]!.slice(0, Number(params[2])).map((id) => ({ id }));
      const counted = Object.keys(counts).find((key) => sql.includes(`from "${key.split('.')[0]}" where "${key.split('.')[1]}"`));
      return [{ count: counted ? counts[counted] : 0 }];
    }),
  };
  return { em: em as unknown as EntityManager, statements };
}

function step(batchSize: number): MergeStepInput {
  return { mergeId: MERGE, survivorId: SURVIVOR, loserId: LOSER, batchSize } as MergeStepInput;
}

describe('quote_request.merge_reassign — the payer (FR-015)', () => {
  it('re-points quote requests whose payer is the loser', async () => {
    const { em, statements } = fakeEm({
      'quote_requests.organization_id': [],
      'quote_request_notifications.organization_id': [],
      'quote_requests.payer_organization_id': ['q-1', 'q-2'],
    });
    const outcome = await makeQuoteRequestMergeReassignCommand('records', step(100)).run({ em } as CommandContext);
    expect(outcome.result).toEqual({ moved: 2, ids: ['q-1', 'q-2'] });
    const payerUpdate = statements.find((s) => s.sql.startsWith('update "quote_requests" set "payer_organization_id" = ?'));
    expect(payerUpdate?.sql).toContain('where "payer_organization_id" = ?');
    expect(payerUpdate?.params).toEqual([SURVIVOR, LOSER, 100]);
  });

  it('spends one batch budget across branch, notifications and payer', async () => {
    const { em, statements } = fakeEm({
      'quote_requests.organization_id': ['q-1', 'q-2'],
      'quote_request_notifications.organization_id': ['n-1'],
      'quote_requests.payer_organization_id': ['q-3', 'q-4'],
    });
    const outcome = await makeQuoteRequestMergeReassignCommand('records', step(4)).run({ em } as CommandContext);
    expect(outcome.result).toEqual({ moved: 4, ids: ['q-1', 'q-2', 'n-1', 'q-3'] });
    const payerUpdate = statements.find((s) => s.sql.startsWith('update "quote_requests" set "payer_organization_id" = ?'));
    expect(payerUpdate?.params).toEqual([SURVIVOR, LOSER, 1]);
  });

  it('names and counts once a quote whose branch and payer were both the loser (block 1 review, item 10)', async () => {
    const { em } = fakeEm({
      'quote_requests.organization_id': ['q-1'],
      'quote_request_notifications.organization_id': [],
      'quote_requests.payer_organization_id': ['q-1', 'q-2'],
    });
    const outcome = await makeQuoteRequestMergeReassignCommand('records', step(100)).run({ em } as CommandContext);
    expect(outcome.result).toEqual({ moved: 2, ids: ['q-1', 'q-2'] });
    expect(outcome.after).toMatchObject({ moved: 2, ids: ['q-1', 'q-2'] });
  });

  it('counts the loser’s payer references in the preview', async () => {
    const { em } = fakeEm({}, {
      'quote_requests.organization_id': 3,
      'quote_request_notifications.organization_id': 1,
      'quote_requests.payer_organization_id': 2,
    });
    expect(await quoteRequestMergeCounts(em, 'records', SURVIVOR, LOSER)).toEqual({
      'QuoteRequest.organizationId': 3,
      'QuoteRequestNotification.organizationId': 1,
      'QuoteRequest.payerOrganizationId': 2,
    });
  });
});
