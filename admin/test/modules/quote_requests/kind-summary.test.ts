import { describe, expect, it } from 'vitest';
import { moneySum } from '@endora-commerce/contracts';
import { kindSummary, type KindSummaryLine } from '../../../../packages/modules/quote_requests/src/admin/lines/kind-summary';
import { quoteNet } from '../../../../packages/modules/quote_requests/src/admin/quote-totals';

/**
 * `specs/208-quote-line-editing/` T064 (FR-027, FR-028; R-13) — the per-kind summary's arithmetic.
 * Its value column sums the **priced** lines exactly; an unpriced line counts in quantity only.
 */

const OPTIONS = [
  { value: 'lamp', label: 'Lamps' },
  { value: 'cable', label: 'Cables' },
  { value: 'mount', label: 'Mounts' },
];

/** A deterministic generator, so a failure reproduces. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function randomLines(count: number, seed: number, unpricedShare: number): KindSummaryLine[] {
  const next = prng(seed);
  const kinds = ['lamp', 'cable', 'mount', 'gone', null];
  return Array.from({ length: count }, () => ({
    quantity: 1 + Math.floor(next() * 500),
    // Prices with 2–4 decimals, so the per-line rounding matters.
    unitPrice: next() < unpricedShare ? null : Math.round(next() * 1_000_000) / 10_000,
    kindValue: kinds[Math.floor(next() * kinds.length)] ?? null,
  }));
}

const valueSum = (summary: ReturnType<typeof kindSummary>): string => moneySum(summary.rows.map((row) => row.value));

describe('208 — kindSummary', () => {
  it('per-kind values sum, to the cent, to the net of the priced lines across 200 random lines', () => {
    for (const seed of [1, 7, 42]) {
      const lines = randomLines(200, seed, 0.3);
      const priced = lines.filter((line) => line.unitPrice !== null);
      expect(priced.length).toBeLessThan(lines.length);
      const expected = quoteNet(priced.map((line) => ({ price: line.unitPrice!, quantity: line.quantity })));
      const summary = kindSummary(lines, OPTIONS);
      expect(valueSum(summary)).toBe(expected);
      expect(summary.pricedValue).toBe(expected);
      expect(summary.quantity).toBe(lines.reduce((sum, line) => sum + line.quantity, 0));
      expect(summary.rows.reduce((sum, row) => sum + row.quantity, 0)).toBe(summary.quantity);
    }
  });

  it('equals the quote net when every line is priced', () => {
    const lines = randomLines(200, 99, 0);
    const net = quoteNet(lines.map((line) => ({ price: line.unitPrice!, quantity: line.quantity })));
    expect(valueSum(kindSummary(lines, OPTIONS))).toBe(net);
  });

  it('an unpriced line counts in quantity and adds nothing to value (A-06)', () => {
    const summary = kindSummary(
      [
        { quantity: 3, unitPrice: '10.005', kindValue: 'lamp' },
        { quantity: 4, unitPrice: null, kindValue: 'lamp' },
        { quantity: 2, unitPrice: 0.1, kindValue: 'cable' },
      ],
      OPTIONS,
    );
    expect(summary.rows).toEqual([
      { kind: 'lamp', label: 'Lamps', quantity: 7, value: '30.02', priced: true },
      { kind: 'cable', label: 'Cables', quantity: 2, value: '0.20', priced: true },
    ]);
    expect(summary.pricedValue).toBe('30.22');
    expect(summary.quantity).toBe(9);
    expect(summary.unpricedLines).toBe(1);
  });

  // Defect: a quote with no agreed price yet showed 0.00 per kind beside rows that show a desired
  // price, as if the lines were worth nothing; nothing said that the value leaves lines out.
  it('a kind with no priced line is not a figure, and the unpriced lines are counted', () => {
    const summary = kindSummary(
      [
        { quantity: 2, unitPrice: null, kindValue: 'lamp' },
        { quantity: 5, unitPrice: null, kindValue: null },
      ],
      OPTIONS,
    );
    expect(summary.rows.map((row) => [row.kind, row.priced])).toEqual([
      ['lamp', false],
      [null, false],
    ]);
    expect(summary.priced).toBe(false);
    expect(summary.unpricedLines).toBe(2);
  });

  // Defect: on *Modify* and the create screen a line whose catalogue entry has not answered (pending,
  // failed, or no catalog:read) was counted under Unclassified, a claim about the product that is false.
  it('a line whose kind is not known yet is counted apart from Unclassified', () => {
    const summary = kindSummary(
      [
        { quantity: 1, unitPrice: 4, kindValue: 'lamp' },
        { quantity: 2, unitPrice: 3, kindValue: undefined },
        { quantity: 6, unitPrice: null, kindValue: undefined },
        { quantity: 5, unitPrice: 1, kindValue: null },
      ],
      OPTIONS,
    );
    expect(summary.rows).toEqual([
      { kind: 'lamp', label: 'Lamps', quantity: 1, value: '4.00', priced: true },
      { kind: null, label: null, quantity: 5, value: '5.00', priced: true },
    ]);
    expect(summary.notClassifiedYet).toEqual({ quantity: 8, value: '6.00', priced: true });
    expect(summary.quantity).toBe(14);
    expect(summary.pricedValue).toBe('15.00');
    expect(kindSummary([{ quantity: 1, unitPrice: 1, kindValue: null }], OPTIONS).notClassifiedYet).toBeNull();
  });

  it('rows follow option order, Unclassified last, collecting no value, an unknown option and a hidden line', () => {
    const summary = kindSummary(
      [
        { quantity: 1, unitPrice: 5, kindValue: null },
        { quantity: 2, unitPrice: 7, kindValue: 'mount' },
        // An option deleted since: Unclassified.
        { quantity: 4, unitPrice: 1, kindValue: 'gone' },
        // A line hidden from the admin arrives with the neutral entry's kindValue (Q-13), priced.
        { quantity: 8, unitPrice: 2.5, kindValue: null },
        { quantity: 3, unitPrice: 1, kindValue: 'lamp' },
      ],
      OPTIONS,
    );
    expect(summary.rows).toEqual([
      { kind: 'lamp', label: 'Lamps', quantity: 3, value: '3.00', priced: true },
      { kind: 'mount', label: 'Mounts', quantity: 2, value: '14.00', priced: true },
      { kind: null, label: null, quantity: 13, value: '29.00', priced: true },
    ]);
  });
});
