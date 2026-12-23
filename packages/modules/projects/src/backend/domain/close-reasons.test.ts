import { describe, expect, it } from 'vitest';
import { LOSS_REASON_REQUIRED, closeReasonIds, namesNoLossReason } from './close-reasons.js';

const A = '0b8f5f0e-2a0e-4f55-8a53-0f3f7cbe0a01';
const B = '6a3b1e9d-0c1f-4a8e-9a2d-4b7f0c5d2e02';

describe('close reasons (specs/223-project-value-and-parties/ FR-037, FR-040)', () => {
  it('a lost close names a reason by either key; a completed one needs none here', () => {
    expect(namesNoLossReason({ outcome: 'lost' })).toBe(true);
    expect(namesNoLossReason({ outcome: 'lost', lossReasonIds: [] })).toBe(true);
    expect(namesNoLossReason({ outcome: 'lost', lossReasonId: A })).toBe(false);
    expect(namesNoLossReason({ outcome: 'lost', lossReasonIds: [A] })).toBe(false);
    expect(namesNoLossReason({ outcome: 'completed' })).toBe(false);
  });

  it('refuses a lost close without a reason at lossReasonId, as the old body did', () => {
    const parsed = LOSS_REASON_REQUIRED.safeParse({ outcome: 'lost', version: 1 });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['lossReasonId']);
  });

  it('unites both keys, lowered and each once, in the order given', () => {
    expect(closeReasonIds([A.toUpperCase()], [B, A])).toEqual([A, B]);
    expect(closeReasonIds(undefined, [])).toEqual([]);
  });
});
