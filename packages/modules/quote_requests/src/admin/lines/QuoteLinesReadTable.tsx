import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { lineAmountHalfUp, type LineGroup, type QuoteRequestSeparator } from '@endora-commerce/contracts';
import { Button, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@endora-commerce/admin-kit/ui';
import { NoFixedPriceMarker } from '@endora-commerce/admin-kit/components';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { useRfqNumberFormat } from '../number-format.js';
import { SectionSummary, sectionTotals, useSectionSummaryText } from '../line-groups.js';
import {
  DifferenceCell,
  ReferenceCell,
  proposalOf,
  referencePriceOf,
  referenceViewOf,
  type CurrentPrices,
  type ReferenceLine,
} from '../reference-view.js';
import { LineAttributeCells, LineAttributeHeads } from './LineAttributeCells.js';
import { LineIdentityCell } from './LineIdentityCell.js';
import { LineTexts } from './LineTexts.js';
import { KindSummary } from './KindSummary.js';
import { SeparatorRow } from './SeparatorRow.js';
import { MinimumWarningBadge, referenceTotalOf, showsNoFixedPrice, type MinimumWarning } from './line-markers.js';
import { readViewSections } from './separators.js';
import { useLineCatalog } from './useLineCatalog.js';

/**
 * `specs/208-quote-line-editing/` T068 — the quote's line table on the read view (*Overview*), moved
 * out of `RfqDetail.tsx`, with the line catalogue (FR-005 – FR-010), descriptions (FR-001),
 * separators (FR-020, FR-023) and the per-kind summary (FR-027, FR-028).
 *
 * Layout (contracts/admin-ui.md §2a; Q-16, U1, U2): identity, the configured attribute columns, then
 * the figures. Every spanning row — group heading, separator, section summary and the totals — spans
 * the **rendered** column count. Identity is sticky on the left and the line total on the right; the
 * table scrolls horizontally inside a container that shows an edge shadow while more is off-screen.
 *
 * The line catalogue only decorates: while it loads or after it fails, every line, price and total
 * still renders, the attribute columns are absent and the summary is hidden. A line the admin may
 * not see arrives as the neutral entry and renders like a deleted product's.
 */

/** The figures and identity of a stored quote line the table reads. */
export interface ReadTableLine extends ReferenceLine {
  productId: string;
  productName: string;
  variantId?: string | null;
  variantLabel: string | null;
  quantity: number;
  agreedUnitPrice: number | null;
  lineNote: string | null;
  /** Spec 208 (FR-001) — the representative's description; absent on older replies. */
  lineDescription?: string | null;
  lineCurrency: string;
  packagingUnitName?: string | null;
  minimumWarning?: MinimumWarning | null;
  groupId?: string | null;
  position?: number;
  noFixedPrice?: true;
}

export interface QuoteLinesReadTableProps {
  readonly rfq: {
    readonly id: string;
    readonly items: readonly ReadTableLine[];
    readonly itemGroups?: readonly LineGroup[] | undefined;
    readonly separators?: readonly QuoteRequestSeparator[] | undefined;
  };
  readonly currentPrices: CurrentPrices;
  readonly currency: string;
  readonly taxRate: number;
  /** The quote's net, VAT and gross (`quoteTotals`); `null` while a line is unpriced. */
  readonly totals: { net: number; tax: number; gross: number } | null;
}

/** Identity, quantity, reference, proposed, difference, agreed, line total. */
const BASE_COLUMN_COUNT = 7;

const EMPTY_SEPARATORS: readonly QuoteRequestSeparator[] = [];

export function QuoteLinesReadTable({ rfq, currentPrices, currency, taxRate, totals }: QuoteLinesReadTableProps): ReactNode {
  const t = useTranslation('core');
  const tQuote = useTranslation('quote_requests');
  const format = useRfqNumberFormat();
  const summaryText = useSectionSummaryText();
  const catalog = useLineCatalog({ quoteRequestId: rfq.id, savedLines: rfq.items });
  const columnCount = BASE_COLUMN_COUNT + catalog.columns.length;
  const sections = useMemo(
    () => readViewSections(rfq.itemGroups ?? [], rfq.items, rfq.separators ?? EMPTY_SEPARATORS),
    [rfq.itemGroups, rfq.items, rfq.separators],
  );
  const kindLines = useMemo(
    () =>
      rfq.items.map((it) => ({
        quantity: it.quantity,
        unitPrice: it.agreedUnitPrice,
        kindValue: catalog.entryOf(it.productId, it.variantId)?.kindValue ?? null,
      })),
    [rfq.items, catalog],
  );

  return (
    <>
      <ScrollContainer>
        <table data-quote-lines="" className="w-full caption-bottom text-sm">
          <TableHeader>
            <TableRow>
              <TableHead className="sticky left-0 z-10 bg-background">{t('rfq.detail.column.product')}</TableHead>
              <LineAttributeHeads columns={catalog.columns} />
              <TableHead>{t('rfq.detail.column.qty')}</TableHead>
              <TableHead>{t('rfq.detail.reference.column.reference')}</TableHead>
              <TableHead>{t('rfq.detail.reference.column.proposed')}</TableHead>
              <TableHead>{t('rfq.detail.reference.column.difference')}</TableHead>
              <TableHead>{t('rfq.detail.column.agreed')}</TableHead>
              <TableHead className="sticky right-0 z-10 bg-background text-right">{t('rfq.detail.column.lineTotal')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sections.flatMap((section) => [
              section.heading !== null ? (
                <TableRow key={`heading-${section.key}`}>
                  <TableHead colSpan={columnCount} scope="colgroup" className="font-semibold text-foreground">
                    {section.heading === '' ? tQuote('lineGroups.ungrouped') : section.heading}
                  </TableHead>
                </TableRow>
              ) : null,
              ...section.rows.map((row) => {
                if (row.kind === 'separator') {
                  return (
                    <SeparatorRow
                      key={`separator-${row.separator.id}`}
                      mode="read"
                      title={row.separator.title}
                      columnCount={columnCount}
                      hiddenFromCustomer={section.emptyOfLines}
                    />
                  );
                }
                const it = row.line;
                const entry = catalog.entryOf(it.productId, it.variantId);
                const lineTotal =
                  it.agreedUnitPrice !== null
                    ? Number(lineAmountHalfUp(it.agreedUnitPrice, it.quantity))
                    : it.desiredUnitPrice !== null
                      ? Number(lineAmountHalfUp(it.desiredUnitPrice, it.quantity))
                      : null;
                const reference = referenceViewOf(it, currentPrices);
                const proposal = proposalOf(it);
                return (
                  // Top-aligned: the minimum badge under the quantity must not lift it
                  // above the other cells' first line (U4).
                  <TableRow key={it.id} className="[&>td]:align-top">
                    <LineIdentityCell productId={it.productId} name={it.productName} variantLabel={it.variantLabel} entry={entry}>
                      {showsNoFixedPrice(it.noFixedPrice === true, it.agreedUnitPrice) ? (
                        <div className="mt-1">
                          <NoFixedPriceMarker />
                        </div>
                      ) : null}
                      <LineTexts lineNote={it.lineNote} lineDescription={it.lineDescription} />
                    </LineIdentityCell>
                    <LineAttributeCells columns={catalog.columns} entry={entry} />
                    <TableCell>
                      <div className="tabular-nums">{it.quantity}</div>
                      <MinimumWarningBadge warning={it.minimumWarning} packagingUnitName={it.packagingUnitName} />
                    </TableCell>
                    <TableCell>
                      <ReferenceCell view={reference} perBaseUnit={Boolean(it.packagingUnitName)} />
                    </TableCell>
                    <TableCell className="tabular-nums">{proposal !== null ? format.unitAmount(proposal) : '—'}</TableCell>
                    <TableCell>
                      <DifferenceCell price={proposal} currency={it.lineCurrency} reference={referencePriceOf(reference)} />
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {it.agreedUnitPrice !== null ? format.unitAmount(it.agreedUnitPrice) : '—'}
                    </TableCell>
                    <TableCell className="sticky right-0 bg-background text-right tabular-nums">
                      {lineTotal !== null ? format.money(lineTotal, it.lineCurrency) : '—'}
                    </TableCell>
                  </TableRow>
                );
              }),
              section.heading !== null && section.lines.length > 0 ? (
                <TableRow key={`summary-${section.key}`} data-section-summary="">
                  <TableCell colSpan={columnCount}>
                    <SectionSummary
                      text={summaryText(
                        sectionTotals(
                          section.lines.map((it) => ({
                            net: it.agreedUnitPrice !== null ? Number(lineAmountHalfUp(it.agreedUnitPrice, it.quantity)) : null,
                            reference: referenceTotalOf(referenceViewOf(it, currentPrices), it.quantity),
                          })),
                          taxRate,
                        ),
                        currency,
                      )}
                    />
                  </TableCell>
                </TableRow>
              ) : null,
            ])}
          </TableBody>
          {totals !== null ? (
            <tfoot className="border-t [&_td]:p-2 [&_th]:p-2">
              {taxRate > 0 ? (
                <>
                  <tr>
                    <th colSpan={columnCount - 1} className="text-right">
                      {t('rfq.detail.netLabel')}
                    </th>
                    <td className="sticky right-0 bg-background text-right tabular-nums">{format.money(totals.net, currency)}</td>
                  </tr>
                  <tr>
                    <th colSpan={columnCount - 1} className="text-right">
                      {t('rfq.detail.taxLabel', { rate: (taxRate * 100).toFixed(0) })}
                    </th>
                    <td className="sticky right-0 bg-background text-right tabular-nums">{format.money(totals.tax, currency)}</td>
                  </tr>
                </>
              ) : null}
              <tr>
                <th colSpan={columnCount - 1} className="text-right font-semibold">
                  {taxRate > 0 ? t('rfq.detail.grossLabel') : t('rfq.detail.totalLabel')}
                </th>
                <td className="sticky right-0 bg-background text-right font-semibold tabular-nums">
                  {format.money(totals.gross, currency)}
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </ScrollContainer>
      <LineCatalogStatus status={catalog.status} onRetry={catalog.retry} />
      <KindSummary kind={catalog.kind} lines={kindLines} currency={currency} />
    </>
  );
}

/**
 * The line catalogue's loading and failure, said once under the table: the table itself stays as it
 * is (Postel's law: the quote is readable without the decoration).
 */
function LineCatalogStatus({ status, onRetry }: { status: 'loading' | 'ready' | 'error'; onRetry: () => void }): ReactNode {
  const t = useTranslation('quote_requests');
  return (
    <div role="status" data-line-catalog-status="" className="mt-2 text-xs text-muted-foreground">
      {status === 'loading' ? <span className="sr-only">{t('quoteLines.catalog.loading')}</span> : null}
      {status === 'error' ? (
        <span className="flex flex-wrap items-center gap-2">
          <span>{t('quoteLines.catalog.unavailable')}</span>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {t('quoteLines.catalog.retry')}
          </Button>
        </span>
      ) : null}
    </div>
  );
}

/**
 * A horizontal scroll container with an edge shadow on each side that has content off-screen — the
 * scroll affordance of Q-16 / U1. Measured on scroll and on resize.
 */
function ScrollContainer({ children }: { children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const measure = useCallback((): void => {
    const node = ref.current;
    if (!node) return;
    const overflow = node.scrollWidth - node.clientWidth;
    const start = overflow > 1 && node.scrollLeft > 1;
    const end = overflow > 1 && node.scrollLeft < overflow - 1;
    setEdges((current) => (current.start === start && current.end === end ? current : { start, end }));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return (): void => observer.disconnect();
  }, [measure]);
  return (
    <div className="relative">
      <div ref={ref} className="b2b-table-scroll w-full overflow-x-auto" onScroll={measure}>
        {children}
      </div>
      {edges.start ? (
        <div
          aria-hidden="true"
          data-scroll-affordance="start"
          className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-foreground/10 to-transparent"
        />
      ) : null}
      {edges.end ? (
        <div
          aria-hidden="true"
          data-scroll-affordance="end"
          className="pointer-events-none absolute inset-y-0 right-0 w-4 bg-gradient-to-l from-foreground/10 to-transparent"
        />
      ) : null}
    </div>
  );
}
