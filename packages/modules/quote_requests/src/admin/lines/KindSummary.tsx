import { useMemo, type ReactNode } from 'react';
import type { QuoteLineCatalog } from '@endora-commerce/contracts';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { useRfqNumberFormat } from '../number-format.js';
import { kindSummary, type KindSummaryLine } from './kind-summary.js';

/**
 * `specs/208-quote-line-editing/` (FR-027, FR-028; R-13; U5) — quantity and value per product kind,
 * under the quote's totals. Hidden while no kind attribute resolves (`kind` `null`: none chosen,
 * deleted, no longer single-select — or the line catalogue has not answered). Kinds in option order,
 * *Unclassified* last; the total row (*Total*) counts the quantity of every line, priced or not, and
 * its value is the **priced** lines' total, which equals the quote's net only when every line is
 * priced. On *Modify* the caller passes its draft lines, so the summary
 * follows unsaved edits.
 *
 * Values are net. A value with no priced line behind it is a dash, not `0.00`, and a note under the
 * table says how many lines have no agreed price (they add nothing to any value). Lines whose kind is
 * not known yet (`kindValue: undefined`, see `kind-summary.ts`) show in their own *Not classified
 * yet* row, never under *Unclassified*.
 */
export interface KindSummaryProps {
  readonly kind: QuoteLineCatalog['kind'];
  readonly lines: readonly KindSummaryLine[];
  readonly currency: string;
}

export function KindSummary({ kind, lines, currency }: KindSummaryProps): ReactNode {
  const t = useTranslation('quote_requests');
  const format = useRfqNumberFormat();
  const summary = useMemo(() => (kind ? kindSummary(lines, kind.options) : null), [kind, lines]);
  if (!kind || !summary || (summary.rows.length === 0 && summary.notClassifiedYet === null)) return null;
  const value = (row: { value: string; priced: boolean }): string =>
    row.priced ? format.money(Number(row.value), currency) : '—';
  return (
    <div className="mt-4 w-full max-w-xl">
      <table className="w-full text-sm" data-kind-summary="">
        <caption className="mb-2 text-left font-semibold">{t('quoteLines.kindSummary.title')}</caption>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th scope="col" className="p-2 text-left font-medium">
              {kind.label}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('quoteLines.kindSummary.quantity')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('quoteLines.kindSummary.value')}
            </th>
          </tr>
        </thead>
        <tbody>
          {summary.rows.map((row) => (
            <tr key={row.kind ?? '\u0000unclassified'} className="border-b border-border">
              <th scope="row" className="p-2 text-left font-normal">
                {row.label ?? t('quoteLines.kindSummary.unclassified')}
              </th>
              <td className="p-2 text-right tabular-nums">{row.quantity}</td>
              <td className="p-2 text-right tabular-nums">{value(row)}</td>
            </tr>
          ))}
          {summary.notClassifiedYet ? (
            <tr className="border-b border-border text-muted-foreground" data-kind-pending="">
              <th scope="row" className="p-2 text-left font-normal italic">
                {t('quoteLines.kindSummary.notClassifiedYet')}
              </th>
              <td className="p-2 text-right tabular-nums">{summary.notClassifiedYet.quantity}</td>
              <td className="p-2 text-right tabular-nums">{value(summary.notClassifiedYet)}</td>
            </tr>
          ) : null}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="p-2 text-left font-semibold">
              {t('quoteLines.kindSummary.total')}
            </th>
            <td className="p-2 text-right font-semibold tabular-nums">{summary.quantity}</td>
            <td className="p-2 text-right font-semibold tabular-nums">
              {value({ value: summary.pricedValue, priced: summary.priced })}
            </td>
          </tr>
        </tfoot>
      </table>
      {summary.unpricedLines > 0 ? (
        <p className="mt-1 text-xs text-muted-foreground" data-kind-unpriced="">
          {t('quoteLines.kindSummary.unpricedLines', { count: summary.unpricedLines })}
        </p>
      ) : null}
    </div>
  );
}
