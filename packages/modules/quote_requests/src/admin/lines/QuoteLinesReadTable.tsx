import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { lineAmountHalfUp, type LineGroup, type QuoteRequestSeparator } from '@endora-commerce/contracts';
import { AlertTriangle } from 'lucide-react';
import { Badge, Button, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@endora-commerce/admin-kit/ui';
import { cn } from '@endora-commerce/admin-kit/lib';
import { NoFixedPriceMarker } from '@endora-commerce/admin-kit/components';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { useRfqNumberFormat } from '../number-format.js';
import { SectionSummary, sectionTotals, useSectionSummaryText } from '../line-groups.js';
import { lineTaxRate, type QuoteTaxRates, type QuoteTotals } from '../quote-totals.js';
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
import {
  LINE_TABLE_SCROLL_GROUP,
  STICKY_END_CELL,
  STICKY_END_LABEL,
  STICKY_SPAN_CONTENT,
  STICKY_START_CELL,
} from './sticky-columns.js';

/**
 * `specs/208-quote-line-editing/` T068 — the quote's line table on the read view (*Overview*), moved
 * out of `RfqDetail.tsx`, with the line catalogue (FR-005 – FR-010), descriptions (FR-001),
 * separators (FR-020, FR-023) and the per-kind summary (FR-027, FR-028).
 *
 * Layout (contracts/admin-ui.md §2a; Q-16, U1, U2): identity, the configured attribute columns, then
 * the figures. Every spanning row — group heading, separator, section summary and the totals — spans
 * the **rendered** column count. Identity is sticky on the left and, from `md`, the line total on the
 * right (`sticky-columns.ts`); the table scrolls horizontally inside a container that shows an edge
 * shadow at the inner edge of a sticky column while content is off-screen there, and that is a
 * named, focusable region while it overflows, so a keyboard can scroll it (WCAG 2.1.1).
 *
 * Semantics: a visually hidden caption; the product cell is each row's header; a group heading and a
 * separator head their rows (`scope="rowgroup"`); each totals label heads its row. Spanning rows keep
 * their content in view while the table scrolls, and a totals label stays beside its amount.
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
  /** Issue #3166 — the line's own VAT rate, read on a `mixed` quote (`lineTaxRate`). */
  taxRate?: number;
  /** Issue #3558 — the line names no variant that can be ordered; `false` on a closed quote. */
  needsVariant?: boolean;
}

/**
 * Issue #3558 — *Set variant* beside a line that needs one, for a reader who may set it; absent for
 * a reader who may only read the quote, who still sees the line marked.
 */
export interface ReadTableVariantAction {
  readonly disabled: boolean;
  /** Why it is disabled, e.g. the unsaved *Modify* draft's note. */
  readonly describedBy?: string | undefined;
  readonly onSet: (line: { id: string; productName: string }) => void;
}

export interface QuoteLinesReadTableProps {
  readonly rfq: QuoteTaxRates & {
    readonly id: string;
    readonly items: readonly ReadTableLine[];
    readonly itemGroups?: readonly LineGroup[] | undefined;
    readonly separators?: readonly QuoteRequestSeparator[] | undefined;
  };
  readonly currentPrices: CurrentPrices;
  readonly currency: string;
  /**
   * The quote's net, VAT per rate and gross (`quoteTotals(rfq.items, rfq)`); `null` while a line is
   * unpriced. With the VAT not known, `gross` is `null` and the total is the net.
   */
  readonly totals: QuoteTotals | null;
  /** Issue #3558 — the action on a line that needs its variant; `null` for a read-only reader. */
  readonly variantAction?: ReadTableVariantAction | null;
  /** Under the table, before the catalogue's status: e.g. whose VAT the totals are (issue #3309). */
  readonly afterTable?: ReactNode;
}

/** Identity, quantity, reference, proposed, difference, agreed, line total. */
const BASE_COLUMN_COUNT = 7;

const EMPTY_SEPARATORS: readonly QuoteRequestSeparator[] = [];

export function QuoteLinesReadTable({
  rfq,
  currentPrices,
  currency,
  totals,
  variantAction = null,
  afterTable = null,
}: QuoteLinesReadTableProps): ReactNode {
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
        kindValue: catalog.entryOf(it.productId, it.variantId)?.kindValue,
      })),
    [rfq.items, catalog],
  );

  return (
    <>
      <LineTableScroll label={tQuote('quoteLines.table.scrollRegion')}>
        <table data-quote-lines="" className="w-full caption-bottom text-sm">
          <caption className="sr-only">{tQuote('quoteLines.table.caption')}</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className={STICKY_START_CELL}>
                {t('rfq.detail.column.product')}
              </TableHead>
              <LineAttributeHeads columns={catalog.columns} />
              <TableHead scope="col">{t('rfq.detail.column.qty')}</TableHead>
              <TableHead scope="col">{t('rfq.detail.reference.column.reference')}</TableHead>
              <TableHead scope="col">{t('rfq.detail.reference.column.proposed')}</TableHead>
              <TableHead scope="col">{t('rfq.detail.reference.column.difference')}</TableHead>
              <TableHead scope="col">{t('rfq.detail.column.agreed')}</TableHead>
              <TableHead scope="col" className={cn('text-right', STICKY_END_CELL)} data-sticky-end="">
                {t('rfq.detail.column.lineTotal')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sections.flatMap((section) => [
              section.heading !== null ? (
                <TableRow key={`heading-${section.key}`} className="hover:bg-transparent">
                  <TableHead colSpan={columnCount} scope="rowgroup" className="font-semibold text-foreground">
                    <div className={STICKY_SPAN_CONTENT}>
                      {section.heading === '' ? tQuote('lineGroups.ungrouped') : section.heading}
                    </div>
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
                  <TableRow key={it.id} className="[&>td]:align-top [&>th]:align-top">
                    <LineIdentityCell productId={it.productId} name={it.productName} variantLabel={it.variantLabel} entry={entry}>
                      {it.needsVariant ? (
                        // Issue #3558 — the quote waits for this line's variant: said on the line, and set
                        // from here by a reader who may.
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <Badge variant="warning">
                            <AlertTriangle className="size-3" aria-hidden="true" /> {tQuote('lineVariant.missing')}
                          </Badge>
                          {variantAction !== null ? (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={variantAction.disabled}
                              aria-label={tQuote('lineVariant.setFor', { product: it.productName })}
                              aria-describedby={variantAction.describedBy}
                              onClick={(): void => variantAction.onSet({ id: it.id, productName: it.productName })}
                            >
                              {tQuote('lineVariant.set')}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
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
                    <TableCell className={cn('whitespace-nowrap text-right tabular-nums', STICKY_END_CELL)}>
                      {lineTotal !== null ? format.money(lineTotal, it.lineCurrency) : '—'}
                    </TableCell>
                  </TableRow>
                );
              }),
              section.heading !== null && section.lines.length > 0 ? (
                <TableRow key={`summary-${section.key}`} data-section-summary="">
                  <TableCell colSpan={columnCount}>
                    <div className={STICKY_SPAN_CONTENT}>
                      <SectionSummary
                        text={summaryText(
                          sectionTotals(
                            section.lines.map((it) => ({
                              net: it.agreedUnitPrice !== null ? Number(lineAmountHalfUp(it.agreedUnitPrice, it.quantity)) : null,
                              reference: referenceTotalOf(referenceViewOf(it, currentPrices), it.quantity),
                              // Issue #3166 — each line at its own rate; `null` = the VAT is not known.
                              taxRate: lineTaxRate(rfq, it),
                            })),
                            null,
                          ),
                          currency,
                        )}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ) : null,
            ])}
          </TableBody>
          {totals !== null ? (
            <tfoot className="border-t [&_td]:p-2 [&_th]:p-2">
              {totals.vatRows.length > 0 ? (
                <>
                  <TotalRow columnCount={columnCount} label={t('rfq.detail.netLabel')} amount={format.money(totals.net, currency)} />
                  {/* Issue #3166 — one VAT row per rate. */}
                  {totals.vatRows.map((row) => (
                    <TotalRow
                      key={row.rate}
                      columnCount={columnCount}
                      label={t('rfq.detail.taxLabel', { rate: (row.rate * 100).toFixed(0) })}
                      amount={format.money(row.vat, currency)}
                    />
                  ))}
                </>
              ) : null}
              <TotalRow
                columnCount={columnCount}
                label={
                  totals.gross === null
                    ? t('rfq.detail.netLabel')
                    : totals.vatRows.length > 0
                      ? t('rfq.detail.grossLabel')
                      : t('rfq.detail.totalLabel')
                }
                amount={format.money(totals.gross ?? totals.net, currency)}
                strong
              />
            </tfoot>
          ) : null}
        </table>
      </LineTableScroll>
      {afterTable}
      <LineCatalogStatus status={catalog.status} onRetry={catalog.retry} />
      <KindSummary kind={catalog.kind} lines={kindLines} currency={currency} />
    </>
  );
}

/**
 * A totals row: the label heads the row and, from `md`, stays just left of the sticky amount, so the
 * two are on screen together however many attribute columns the table has.
 */
function TotalRow(props: { columnCount: number; label: string; amount: string; strong?: boolean }): ReactNode {
  return (
    <tr>
      <th scope="row" colSpan={props.columnCount - 1} className={cn('text-left md:text-right', props.strong && 'font-semibold')}>
        {/* Below `md` the total is not sticky: the label and its amount stay together at the left edge. */}
        <span className={cn(STICKY_END_LABEL, 'max-md:sticky max-md:left-2 max-md:whitespace-nowrap')}>
          {props.label}
          <span className="tabular-nums md:hidden"> {props.amount}</span>
        </span>
      </th>
      <td
        className={cn(
          'hidden whitespace-nowrap text-right tabular-nums md:table-cell',
          props.strong && 'font-semibold',
          STICKY_END_CELL,
        )}
      >
        {props.amount}
      </td>
    </tr>
  );
}

/**
 * The line catalogue's loading and failure, said once under the table: the table itself stays as it
 * is (Postel's law: the quote is readable without the decoration). *Retry* stays mounted, and keeps
 * focus, while the read it started is loading; when the read answers and the notice goes, focus moves
 * to the notice's place rather than falling to the page.
 */
export function LineCatalogStatus({ status, onRetry }: { status: 'loading' | 'ready' | 'error'; onRetry: () => void }): ReactNode {
  const t = useTranslation('quote_requests');
  const rootRef = useRef<HTMLDivElement>(null);
  /** Whether *Retry* has focus: it is unmounted, without a blur, when the read answers. */
  const retryFocused = useRef(false);
  /** `requested`: clicked, the read not started yet; `loading`: the read it started is running. */
  const [retry, setRetry] = useState<'requested' | 'loading' | null>(null);
  const showRetry = status === 'error' || (retry !== null && status === 'loading');
  useEffect(() => {
    if (retry === 'requested' && status === 'loading') setRetry('loading');
    else if (retry === 'loading' && status !== 'loading') {
      setRetry(null);
      // The button goes with the notice: keep focus at its place rather than on the page body.
      if (status === 'ready' && retryFocused.current) rootRef.current?.focus();
      retryFocused.current = false;
    }
  }, [status, retry]);
  return (
    <div ref={rootRef} tabIndex={-1} className="mt-2 text-xs text-muted-foreground focus:outline-none">
      <div role="status" data-line-catalog-status="">
        {status === 'loading' ? <span className="sr-only">{t('quoteLines.catalog.loading')}</span> : null}
        {status === 'error' ? <span>{t('quoteLines.catalog.unavailable')}</span> : null}
      </div>
      {showRetry ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-1"
          aria-disabled={status === 'loading' || undefined}
          onFocus={() => {
            retryFocused.current = true;
          }}
          onBlur={() => {
            retryFocused.current = false;
          }}
          onClick={() => {
            if (status === 'loading') return;
            setRetry('requested');
            onRetry();
          }}
        >
          {t('quoteLines.catalog.retry')}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * A field focused inside the scroll container but under a sticky cell — the identity column on the
 * left, the sticky total and actions on the right from `md` — is scrolled clear of it (WCAG 2.4.11).
 * The browser's own focus scrolling only brings it inside the container, and a sticky cell covers
 * part of that. Content of a sticky cell or a sticky spanning row is never moved.
 */
function revealFocused(container: HTMLElement | null, target: EventTarget): void {
  if (!container || !(target instanceof HTMLElement) || target === container) return;
  // Focus bubbles through React from a portal (the *Move to group* menu): not this table's field.
  if (!container.contains(target)) return;
  const cell = target.closest('td, th');
  if (target.closest('.sticky') || (cell instanceof HTMLElement && getComputedStyle(cell).position === 'sticky')) return;
  const box = container.getBoundingClientRect();
  const field = target.getBoundingClientRect();
  const stickyWidth = (selector: string): number => {
    const cell = container.querySelector<HTMLElement>(selector);
    return cell && getComputedStyle(cell).position === 'sticky' ? cell.getBoundingClientRect().width : 0;
  };
  const start = box.left + stickyWidth('thead [data-line-identity], thead th:first-child');
  const end = box.right - stickyWidth('thead [data-sticky-end]') - stickyWidth('thead [data-sticky-actions]');
  const margin = 8;
  if (field.left < start + margin) container.scrollLeft -= start + margin - field.left;
  else if (field.right > end - margin && field.width < end - start) container.scrollLeft += field.right - (end - margin);
}

/**
 * A field focused inside a sticky wrapper — the description row's content sticks to the left edge —
 * is not scrolled into view by the browser, so it could stay under the app's top bar or the save bar
 * (WCAG 2.4.11). After the browser's own focus scrolling, the page is scrolled so the field clears
 * its own `scroll-margin` top and bottom (`FOCUS_CLEARS_STICKY_BARS` on the editors' line region).
 */
function revealFocusedVertically(container: HTMLElement | null, target: EventTarget): void {
  if (!container || !(target instanceof HTMLElement) || !container.contains(target)) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== target) return;
    const style = getComputedStyle(target);
    const top = parseFloat(style.scrollMarginTop) || 0;
    const bottom = parseFloat(style.scrollMarginBottom) || 0;
    if (top === 0 && bottom === 0) return;
    const box = target.getBoundingClientRect();
    const scroller = document.scrollingElement ?? document.documentElement;
    if (box.top < top) scroller.scrollBy(0, box.top - top);
    else if (box.bottom > window.innerHeight - bottom && box.height < window.innerHeight - top - bottom) {
      scroller.scrollBy(0, box.bottom - (window.innerHeight - bottom));
    }
  });
}

/**
 * The horizontal scroll container of a quote line table (Q-16 / U1), measured once laid out, on
 * scroll and when the container or the table changes size:
 *
 * - `data-overflow-start` / `data-overflow-end` while content is off-screen on that side, which
 *   turns on the sticky columns' inner edge shadows (`sticky-columns.ts`); below `md`, where the
 *   line total is not sticky, the end edge shows its own shadow;
 * - `--lines-viewport` (the visible width) on the container, and `--lines-end-width` (the sticky
 *   total's width, from the header cell marked `data-sticky-end`) on the table's footer, which
 *   spanning rows and totals labels stick by;
 * - while it overflows, a focusable, named region with a focus ring, so a keyboard can scroll it.
 *
 * Focus is revealed (sideways and vertically) only when the keyboard or a script moves it: never
 * while a pointer is pressed, which would scroll the target away from the click in progress.
 */
export function LineTableScroll({ label, children }: { label: string; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  // Focus given by a pointer press is where the pointer already is: scrolling for it moved the
  // target from under a click in progress (a press near the bottom edge on *Remove* released over
  // another element and never fired). Set on press, cleared when the press ends anywhere.
  const pointerDown = useRef(false);
  useEffect(() => {
    const release = (): void => {
      pointerDown.current = false;
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return (): void => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, []);
  const [edges, setEdges] = useState({ overflows: false, start: false, end: false });
  /** The custom properties last written, so an unchanged value is not written again. */
  const written = useRef(new Map<string, string>());
  const measure = useCallback((): void => {
    const node = ref.current;
    if (!node) return;
    const overflow = node.scrollWidth - node.clientWidth;
    const overflows = overflow > 1;
    const start = overflows && node.scrollLeft > 1;
    const end = overflows && node.scrollLeft < overflow - 1;
    const write = (name: string, value: string): void => {
      if (written.current.get(name) === value) return;
      written.current.set(name, value);
      node.style.setProperty(name, value);
    };
    write('--lines-viewport', `${node.clientWidth}px`);
    // The sticky total's width is read by the totals' labels alone, so it is set on the table's
    // footer, not here: a custom property changed on the container restyles every row under it,
    // and the total's width changes as a figure is typed (at 1,000 lines about a third of a second).
    const feet = node.querySelectorAll<HTMLElement>('tfoot');
    if (feet.length > 0) {
      const endCell = node.querySelector<HTMLElement>('[data-sticky-end]');
      const endWidth = `${endCell ? endCell.getBoundingClientRect().width : 0}px`;
      for (const foot of feet) {
        if (foot.style.getPropertyValue('--lines-end-width') !== endWidth) foot.style.setProperty('--lines-end-width', endWidth);
      }
    }
    const actionsCell = node.querySelector<HTMLElement>('[data-sticky-actions]');
    write('--lines-actions-width', `${actionsCell ? actionsCell.getBoundingClientRect().width : 0}px`);
    setEdges((current) =>
      current.overflows === overflows && current.start === start && current.end === end ? current : { overflows, start, end },
    );
  }, []);
  // Measured once laid out, then on a scroll and whenever the container, the table or one of the two
  // sticky header cells changes size — not after every render: at 1,000 lines a measure per keystroke
  // forced a layout of the whole table before the browser's own (issue #3700 with spec 208's table).
  useLayoutEffect(measure, [measure]);
  const observer = useRef<ResizeObserver | null>(null);
  const observed = useRef<readonly Element[]>([]);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const created = new ResizeObserver(measure);
    observer.current = created;
    return (): void => {
      created.disconnect();
      observer.current = null;
      observed.current = [];
    };
  }, [measure]);
  // The cells are observed themselves: a column can widen while another narrows, and the table keeps
  // its size (a line's *Split line* going away). Looked up after each render, which reads no layout,
  // because a header cell can be drawn anew.
  useEffect(() => {
    const node = ref.current;
    const current = observer.current;
    if (!node || !current) return;
    const targets = [
      node,
      node.firstElementChild,
      node.querySelector('[data-sticky-end]'),
      node.querySelector('[data-sticky-actions]'),
    ].filter((target): target is Element => target !== null);
    if (targets.length === observed.current.length && targets.every((target, at) => target === observed.current[at])) return;
    current.disconnect();
    for (const target of targets) current.observe(target);
    observed.current = targets;
  });
  return (
    <div className="relative">
      <div
        ref={ref}
        className={cn(
          LINE_TABLE_SCROLL_GROUP,
          'b2b-table-scroll w-full overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        )}
        onScroll={measure}
        onPointerDownCapture={(): void => {
          pointerDown.current = true;
        }}
        onFocus={(event): void => {
          // Keyboard and programmatic focus only (see `pointerDown`).
          if (pointerDown.current) return;
          revealFocused(ref.current, event.target);
          revealFocusedVertically(ref.current, event.target);
        }}
        data-overflow-start={edges.start ? '' : undefined}
        data-overflow-end={edges.end ? '' : undefined}
        {...(edges.overflows ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
      >
        {children}
      </div>
      {edges.end ? (
        <div
          aria-hidden="true"
          data-scroll-affordance="end"
          className="pointer-events-none absolute inset-y-0 right-0 w-4 rounded-r-md bg-linear-to-l from-foreground/10 to-transparent md:hidden"
        />
      ) : null}
    </div>
  );
}
