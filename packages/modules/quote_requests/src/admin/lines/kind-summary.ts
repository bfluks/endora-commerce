import { lineAmountHalfUp, moneySum } from '@endora-commerce/contracts';

/**
 * `specs/208-quote-line-editing/` (FR-027, FR-028; research R-13) — the per-kind summary of quote
 * lines: quantity and value per option of the kind attribute, in option order, then *Unclassified*.
 *
 * Values use the `quote-totals.ts` rule (each line's price × quantity half-up, summed exactly), so
 * the value column sums to the net of the **priced** lines, which is the quote's net only when every
 * line is priced. An unpriced line counts in quantity only. A line without a kind value — no value,
 * an option deleted since, or a line hidden from the admin (the neutral catalogue entry) — counts
 * under *Unclassified*. Separators are not lines and never reach this function.
 *
 * A line whose catalogue entry has not answered yet — the read is pending or failed, or the admin
 * lacks `catalog:read` on a line not saved yet — is **not** *Unclassified*: its kind is unknown, not
 * absent. The caller says so with `kindValue: undefined` (what `entryOf(…)?.kindValue` gives for an
 * unanswered line), and the line counts in {@link KindSummary.notClassifiedYet}, never in a kind row.
 */

export interface KindSummaryLine {
  readonly quantity: number;
  /** The line's unit price; `null` = unpriced. */
  readonly unitPrice: number | string | null;
  /**
   * The option value of the kind attribute (`QuoteLineCatalogEntry.kindValue`); `null` = none
   * (*Unclassified*); `undefined` = not known yet, the line's catalogue entry has not answered.
   * Required, so a caller cannot leave it out by accident: pass `catalog.entryOf(…)?.kindValue`.
   */
  readonly kindValue: string | null | undefined;
}

export interface KindSummaryOption {
  readonly value: string;
  readonly label: string;
}

export interface KindSummaryRow {
  /** The option value; `null` = *Unclassified*. */
  readonly kind: string | null;
  /** The option label; `null` = *Unclassified* (the caller names it). */
  readonly label: string | null;
  readonly quantity: number;
  /** The priced lines' value, a two-place decimal; `'0.00'` when none of them is priced. */
  readonly value: string;
  /** Whether any of its lines is priced; `false` = the value is not a figure (shown as a dash). */
  readonly priced: boolean;
}

export interface KindSummary {
  /** Kinds holding a line, in option order, then *Unclassified* when it holds one. */
  readonly rows: readonly KindSummaryRow[];
  /** The lines whose kind is not known yet; `null` when there is none. Never part of `rows`. */
  readonly notClassifiedYet: Omit<KindSummaryRow, 'kind' | 'label'> | null;
  /** Every line's quantity. */
  readonly quantity: number;
  /** The priced lines' net, a two-place decimal. */
  readonly pricedValue: string;
  /** Whether any line is priced. */
  readonly priced: boolean;
  /** How many lines have no price; they add nothing to any value. */
  readonly unpricedLines: number;
}

type Bucket = { quantity: number; amounts: string[] };
const rowOf = (bucket: Bucket): Omit<KindSummaryRow, 'kind' | 'label'> => ({
  quantity: bucket.quantity,
  value: moneySum(bucket.amounts),
  priced: bucket.amounts.length > 0,
});

export function kindSummary(
  lines: readonly KindSummaryLine[],
  options: readonly KindSummaryOption[],
): KindSummary {
  const known = new Set(options.map((option) => option.value));
  const buckets = new Map<string | null, Bucket>();
  const pending: Bucket = { quantity: 0, amounts: [] };
  const amounts: string[] = [];
  let quantity = 0;
  let unpricedLines = 0;
  for (const line of lines) {
    let bucket = pending;
    if (line.kindValue !== undefined) {
      const kind = line.kindValue !== null && known.has(line.kindValue) ? line.kindValue : null;
      bucket = buckets.get(kind) ?? { quantity: 0, amounts: [] };
      buckets.set(kind, bucket);
    }
    bucket.quantity += line.quantity;
    quantity += line.quantity;
    if (line.unitPrice !== null) {
      const amount = lineAmountHalfUp(line.unitPrice, line.quantity);
      bucket.amounts.push(amount);
      amounts.push(amount);
    } else {
      unpricedLines += 1;
    }
  }
  const pendingLines = lines.filter((line) => line.kindValue === undefined).length;
  const rows: KindSummaryRow[] = [];
  for (const option of options) {
    const bucket = buckets.get(option.value);
    // Taken once: a repeated option value would count its lines twice.
    buckets.delete(option.value);
    if (bucket) rows.push({ kind: option.value, label: option.label, ...rowOf(bucket) });
  }
  const unclassified = buckets.get(null);
  if (unclassified) rows.push({ kind: null, label: null, ...rowOf(unclassified) });
  return {
    rows,
    notClassifiedYet: pendingLines > 0 ? rowOf(pending) : null,
    quantity,
    pricedValue: moneySum(amounts),
    priced: amounts.length > 0,
    unpricedLines,
  };
}
