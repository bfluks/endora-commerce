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
 */

export interface KindSummaryLine {
  readonly quantity: number;
  /** The line's unit price; `null` = unpriced. */
  readonly unitPrice: number | string | null;
  /** The option value of the kind attribute (`QuoteLineCatalogEntry.kindValue`); `null` = none. */
  readonly kindValue: string | null;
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
  /** The priced lines' value, a two-place decimal. */
  readonly value: string;
}

export interface KindSummary {
  /** Kinds holding a line, in option order, then *Unclassified* when it holds one. */
  readonly rows: readonly KindSummaryRow[];
  /** Every line's quantity. */
  readonly quantity: number;
  /** The priced lines' net, a two-place decimal. */
  readonly pricedValue: string;
}

export function kindSummary(
  lines: readonly KindSummaryLine[],
  options: readonly KindSummaryOption[],
): KindSummary {
  const known = new Set(options.map((option) => option.value));
  const buckets = new Map<string | null, { quantity: number; amounts: string[] }>();
  const amounts: string[] = [];
  let quantity = 0;
  for (const line of lines) {
    const kind = line.kindValue !== null && known.has(line.kindValue) ? line.kindValue : null;
    const bucket = buckets.get(kind) ?? { quantity: 0, amounts: [] };
    bucket.quantity += line.quantity;
    quantity += line.quantity;
    if (line.unitPrice !== null) {
      const amount = lineAmountHalfUp(line.unitPrice, line.quantity);
      bucket.amounts.push(amount);
      amounts.push(amount);
    }
    buckets.set(kind, bucket);
  }
  const rows: KindSummaryRow[] = [];
  for (const option of options) {
    const bucket = buckets.get(option.value);
    // Taken once: a repeated option value would count its lines twice.
    buckets.delete(option.value);
    if (bucket) rows.push({ kind: option.value, label: option.label, quantity: bucket.quantity, value: moneySum(bucket.amounts) });
  }
  const unclassified = buckets.get(null);
  if (unclassified) {
    rows.push({ kind: null, label: null, quantity: unclassified.quantity, value: moneySum(unclassified.amounts) });
  }
  return { rows, quantity, pricedValue: moneySum(amounts) };
}
