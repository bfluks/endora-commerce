import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * `specs/225-quote-decline-reasons/` (customer-api.md §2, §3) — the bodies the buyer's two answers
 * send. The windows and their actions are tested against these helpers' arguments; this is where an
 * argument becomes a field.
 */
const apiMutate = vi.fn(async () => ({ data: {} }));
vi.mock('../../lib/api/mutations', () => ({
  apiGetAuthed: vi.fn(),
  apiMutate: (...args: unknown[]) => apiMutate(...(args as [])),
}));

const { rejectRevision, requestRfqChange } = await import('../../lib/api/rfq');

const RFQ_ID = '11111111-2222-4333-8444-555555555555';

afterEach(() => apiMutate.mockClear());

describe('the answer requests', () => {
  it.each([
    [['Too dear', 'price_too_high'], { expectedRevisionNumber: 4, reason: 'Too dear', reasonCode: 'price_too_high' }],
    [[undefined, 'price_too_high'], { expectedRevisionNumber: 4, reasonCode: 'price_too_high' }],
    [['Too dear', undefined], { expectedRevisionNumber: 4, reason: 'Too dear' }],
    [[undefined, undefined], { expectedRevisionNumber: 4 }],
  ] as const)('a decline with %j sends %j', async ([reason, reasonCode], body) => {
    await rejectRevision('sess-1', RFQ_ID, 4, reason, reasonCode);
    expect(apiMutate).toHaveBeenCalledWith({
      method: 'POST',
      path: `/api/v1/quote-requests/${RFQ_ID}/reject-revision`,
      body,
      sessionCookie: 'sess-1',
    });
  });

  it('a change request sends the revision and the comment', async () => {
    await requestRfqChange('sess-1', RFQ_ID, 4, 'Please quote 500 pieces');
    expect(apiMutate).toHaveBeenCalledWith({
      method: 'POST',
      path: `/api/v1/quote-requests/${RFQ_ID}/request-change`,
      body: { expectedRevisionNumber: 4, comment: 'Please quote 500 pieces' },
      sessionCookie: 'sess-1',
    });
  });
});
