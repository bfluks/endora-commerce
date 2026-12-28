import { describe, expect, it } from 'vitest';
import { isBeingChanged } from './change-request-state.js';

/**
 * `specs/225-quote-decline-reasons/` (research R-04) — no closed or accepted quote reads as being
 * changed, whatever `change_requested_at` still holds: an order's completion, an expiry or a
 * supersede ends the state by the status alone (SC-006).
 */
describe('isBeingChanged', () => {
  const asked = new Date('2026-12-28T10:00:00Z');
  it.each([
    ['Pending', true],
    ['Created from admin', true],
    ['Approved', false],
    ['Completed', false],
    ['Canceled', false],
    ['Expired', false],
    ['Superseded', false],
  ] as const)('%s with an unanswered request: %s', (status, expected) => {
    expect(isBeingChanged({ status, changeRequestedAt: asked })).toBe(expected);
    expect(isBeingChanged({ status, changeRequestedAt: null })).toBe(false);
  });
});
