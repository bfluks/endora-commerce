import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { QuoteLineCatalog } from '@endora-commerce/contracts';
import { QUOTE_LINE_CATALOG_NEUTRAL_ENTRY } from '@endora-commerce/contracts';
import { BUNDLE, RFQ_ID, renderRfqDetail, rfqPayloadWithLines } from './rfq-reference-fixtures';

/**
 * `specs/208-quote-line-editing/` T067 (FR-001, FR-002, FR-005 – FR-010, FR-020 – FR-023, FR-027,
 * FR-028; Q-13, Q-16; U1, U2, U5) — the quote's read view with the line catalogue: identity, the
 * configured attribute columns, descriptions, separators and the per-kind summary, and the table
 * layout every spanning row and the sticky columns depend on.
 */

const getSpy = vi.fn();
const postSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: (...args: unknown[]) => postSpy(...args),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock('@endora-commerce/admin-kit/components', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/components')>(
    '@endora-commerce/admin-kit/components',
  );
  return { ...actual, CustomFieldValuesPanel: () => null };
});

const { RfqDetail } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqDetail');

const QUOTE_EN = JSON.parse(
  readFileSync(resolve(process.cwd(), '../packages/modules/quote_requests/i18n/en.json'), 'utf8'),
) as Record<string, string>;
function en(key: string): string {
  const value = QUOTE_EN[key];
  if (value === undefined) throw new Error(`no quote_requests key ${key}`);
  return value;
}
const SCREEN_BUNDLE = { ...BUNDLE, quote_requests: QUOTE_EN };

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const G_HALL = uuid(901);
const G_EMPTY = uuid(902);
const P = { lamp: uuid(11), cable: uuid(12), gone: uuid(13), hidden: uuid(14) };
const V_LAMP = uuid(21);
const CATALOG_URL = `/api/v1/admin/quote-requests/${RFQ_ID}/line-catalog`;
/** The rendered columns before any attribute column: identity, qty, reference, proposed, difference, agreed, line total. */
const BASE_COLUMNS = 7;

interface LineSpec {
  name: string;
  productId: string;
  variantId?: string | null;
  groupId: string | null;
  position: number;
  quantity: number;
  agreed: number | null;
  desired?: number | null;
  note?: string | null;
  description?: string | null;
}

const PRICED: LineSpec[] = [
  { name: 'Brass lamp', productId: P.lamp, variantId: V_LAMP, groupId: G_HALL, position: 0, quantity: 2, agreed: 10, note: 'Deliver in May', description: 'Brass finish, as sampled' },
  { name: 'Flat cable', productId: P.cable, groupId: G_HALL, position: 1, quantity: 4, agreed: 2.5 },
  { name: 'Retired spot', productId: P.gone, groupId: null, position: 0, quantity: 1, agreed: 1 },
  { name: 'Secret lamp', productId: P.hidden, groupId: null, position: 1, quantity: 3, agreed: 3 },
];

function quote(lines: LineSpec[] = PRICED): Record<string, unknown> {
  const base = rfqPayloadWithLines(
    lines.map((line, i) => ({ id: uuid(100 + i), productId: line.productId, productName: line.name, quantity: line.quantity })),
  );
  const items = (base['items'] as Array<Record<string, unknown>>).map((item, i) => {
    const line = lines[i]!;
    return {
      ...item,
      variantId: line.variantId ?? null,
      variantLabel: line.variantId ? 'Blue' : null,
      groupId: line.groupId,
      position: line.position,
      agreedUnitPrice: line.agreed,
      desiredUnitPrice: line.desired ?? null,
      customerProposedUnitPrice: null,
      lineNote: line.note ?? null,
      lineDescription: line.description ?? null,
    };
  });
  return {
    ...base,
    itemGroups: [
      { id: G_HALL, name: 'Hall', position: 0 },
      { id: G_EMPTY, name: 'Later phase', position: 1 },
    ],
    items,
    separators: [
      { id: uuid(301), title: 'Cabling', groupId: G_HALL, lineIndex: 1, ordinal: 0 },
      { id: uuid(302), title: 'Phase two', groupId: G_EMPTY, lineIndex: 0, ordinal: 0 },
      { id: uuid(303), title: 'Spares', groupId: null, lineIndex: 0, ordinal: 0 },
    ],
  };
}

const COLUMNS4 = [
  { key: 'finish', label: 'Finish' },
  { key: 'voltage', label: 'Voltage' },
  { key: 'ip', label: 'IP rating' },
  { key: 'colour', label: 'Colour' },
];

function catalog(columnCount: number, withKind = true): QuoteLineCatalog {
  return {
    columns: COLUMNS4.slice(0, columnCount),
    kind: withKind
      ? { key: 'kind', label: 'Kind', options: [{ value: 'lamp', label: 'Lamps' }, { value: 'cable', label: 'Cables' }] }
      : null,
    entries: {
      [`${P.lamp}:${V_LAMP}`]: {
        exists: true,
        sku: 'LMP-01-BLU',
        thumbnailUrl: 'https://cdn.example.test/lamp.jpg',
        values: { finish: 'Brass', voltage: '230 V', ip: null, colour: 'Blue' },
        kindValue: 'lamp',
      },
      [`${P.cable}:-`]: { exists: true, sku: 'CBL-2', thumbnailUrl: null, values: { finish: 'Matt' }, kindValue: 'cable' },
      // A deleted product and one hidden from this admin answer the same neutral entry (Q-13).
      [`${P.gone}:-`]: QUOTE_LINE_CATALOG_NEUTRAL_ENTRY,
      [`${P.hidden}:-`]: QUOTE_LINE_CATALOG_NEUTRAL_ENTRY,
    },
  };
}

function install(payload: Record<string, unknown>, lineCatalog: () => Promise<unknown>): void {
  getSpy.mockImplementation((url: string) => {
    if (url === CATALOG_URL) return lineCatalog();
    if (url === `/api/v1/admin/quote-requests/${RFQ_ID}`) return Promise.resolve({ data: payload });
    return Promise.resolve({ data: {} });
  });
  postSpy.mockResolvedValue({ data: {} });
}

function linesTable(): HTMLTableElement {
  const table = document.querySelector<HTMLTableElement>('table[data-quote-lines]');
  if (!table) throw new Error('no quote lines table');
  return table;
}

function lineRow(name: string): HTMLTableRowElement {
  return within(linesTable()).getByText(name).closest('tr') as HTMLTableRowElement;
}

/** The body rows in order: `h:` heading, `s:` separator, `l:` line, `sum` section summary. */
function rowSequence(): string[] {
  return [...linesTable().tBodies[0]!.rows].map((row) => {
    if (row.hasAttribute('data-separator')) return `s:${row.cells[0]!.firstElementChild!.firstElementChild!.textContent}`;
    if (row.querySelector('th[scope="rowgroup"]')) return `h:${row.textContent}`;
    if (row.hasAttribute('data-section-summary')) return 'sum';
    return `l:${row.querySelector('strong')?.textContent}`;
  });
}

async function shown(permissions: readonly string[] = ['rfqs:handle', 'catalog:read']): Promise<void> {
  renderRfqDetail(RfqDetail, 'en', SCREEN_BUNDLE, { permissions });
  await screen.findByText('Brass lamp');
}

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
});

describe('208 — the quote read view with the line catalogue', () => {
  it.each([0, 2, 4])('with %i attribute columns, every spanning row spans the rendered column count (U2)', async (n) => {
    install(quote(), () => Promise.resolve({ data: catalog(n) }));
    await shown();
    await waitFor(() => expect(linesTable().tHead!.rows[0]!.cells).toHaveLength(BASE_COLUMNS + n));
    const count = BASE_COLUMNS + n;
    const table = linesTable();
    const headings = table.querySelectorAll<HTMLTableCellElement>('tbody tr:not([data-separator]) > th[scope="rowgroup"]');
    const separators = table.querySelectorAll<HTMLTableCellElement>('tbody tr[data-separator] > th[scope="rowgroup"]');
    const summaries = table.querySelectorAll<HTMLTableCellElement>('tbody tr[data-section-summary] > td');
    expect(headings).toHaveLength(3);
    expect(separators).toHaveLength(3);
    expect(summaries).toHaveLength(2);
    for (const cell of [...headings, ...separators, ...summaries]) expect(cell.colSpan).toBe(count);
    const footRows = [...table.tFoot!.rows];
    expect(footRows.length).toBeGreaterThan(0);
    for (const row of footRows) {
      expect([...row.cells].reduce((sum, cell) => sum + cell.colSpan, 0)).toBe(count);
    }
    // The configured columns sit right after the identity column, in setting order.
    expect([...table.tHead!.rows[0]!.cells].slice(1, 1 + n).map((cell) => cell.textContent)).toEqual(
      COLUMNS4.slice(0, n).map((column) => column.label),
    );
  });

  it('identity sticky left, line total sticky right from md, attribute columns with a minimum width, and a scroll affordance (Q-16, U1)', async () => {
    install(quote(), () => Promise.resolve({ data: catalog(4) }));
    await shown();
    await waitFor(() => expect(linesTable().tHead!.rows[0]!.cells).toHaveLength(BASE_COLUMNS + 4));
    const head = [...linesTable().tHead!.rows[0]!.cells];
    const row = [...lineRow('Brass lamp').cells];
    // The classes are the rule here: sticky on the card's background, the total only from md (a
    // sticky pair leaves a phone no room for the figures).
    for (const cell of [head[0]!, row[0]!]) expect(cell.className).toMatch(/^(?=.*(^|\s)sticky(\s|$))(?=.*(^|\s)left-0(\s|$))(?=.*(^|\s)bg-card(\s|$))/);
    for (const cell of [head.at(-1)!, row.at(-1)!]) {
      expect(cell.className).toMatch(/^(?=.*(^|\s)md:sticky(\s|$))(?=.*(^|\s)md:right-0(\s|$))(?=.*(^|\s)bg-card(\s|$))/);
      expect(cell.className).not.toMatch(/(^|\s)sticky(\s|$)/);
    }
    for (const cell of head.slice(1, 5)) expect(cell.className).toContain('min-w-[8rem]');

    const scroller = linesTable().parentElement!;
    expect(scroller.className).toContain('overflow-x-auto');
    // Not overflowing: no shadow, and no tab stop for a region with nothing to scroll.
    expect(scroller).not.toHaveAttribute('data-overflow-end');
    expect(scroller).not.toHaveAttribute('tabindex');
    expect(screen.queryByRole('region', { name: en('quoteLines.table.scrollRegion') })).toBeNull();
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 1600 });
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 600 });
    fireEvent.scroll(scroller);
    expect(scroller).toHaveAttribute('data-overflow-end');
    expect(scroller).not.toHaveAttribute('data-overflow-start');
    // Overflowing: a keyboard can reach and scroll it (WCAG 2.1.1).
    expect(screen.getByRole('region', { name: en('quoteLines.table.scrollRegion') })).toBe(scroller);
    expect(scroller).toHaveAttribute('tabindex', '0');
    // Scrolled to the end: the shadow moves to the start.
    Object.defineProperty(scroller, 'scrollLeft', { configurable: true, value: 1000 });
    fireEvent.scroll(scroller);
    expect(scroller).not.toHaveAttribute('data-overflow-end');
    expect(scroller).toHaveAttribute('data-overflow-start');
  });

  // Defect: a screen reader read each price with no product to say whose it was, the separators and
  // group headings as plain cells, and the totals' labels as headers of nothing.
  it('names the table, heads each line by its product and each totals row by its label', async () => {
    install(quote(), () => Promise.resolve({ data: catalog(0) }));
    await shown();
    expect(screen.getByRole('table', { name: en('quoteLines.table.caption') })).toBe(linesTable());
    expect(within(lineRow('Brass lamp')).getAllByRole('rowheader')).toEqual([lineRow('Brass lamp').cells[0]]);
    for (const row of linesTable().tFoot!.rows) expect(row.cells[0]!).toHaveAttribute('scope', 'row');
  });

  it('lines show thumbnail or placeholder, code and attribute values; a deleted or hidden product shows only its stored name', async () => {
    install(quote(), () => Promise.resolve({ data: catalog(2) }));
    await shown();
    const lamp = await waitFor(() => {
      const row = lineRow('Brass lamp');
      expect(row.querySelector('img')).not.toBeNull();
      return row;
    });
    expect(lamp.querySelector('img')).toHaveAttribute('src', 'https://cdn.example.test/lamp.jpg');
    expect(within(lamp).getByText('LMP-01-BLU')).toBeInTheDocument();
    expect([...lamp.cells].slice(1, 3).map((cell) => cell.textContent)).toEqual(['Brass', '230 V']);
    expect(within(lamp).getByRole('link')).toHaveAttribute('href', `/catalog/products/${P.lamp}`);

    const cable = lineRow('Flat cable');
    expect(cable.querySelector('img')).toBeNull();
    expect(cable.querySelector('[data-thumbnail-placeholder]')).not.toBeNull();
    expect(within(cable).getByRole('link')).toBeInTheDocument();

    for (const name of ['Retired spot', 'Secret lamp']) {
      const row = lineRow(name);
      expect(row.querySelector('img')).toBeNull();
      expect(row.querySelector('[data-thumbnail-placeholder]')).not.toBeNull();
      expect(within(row).queryByRole('link')).toBeNull();
      expect([...row.cells].slice(1, 3).map((cell) => cell.textContent)).toEqual(['', '']);
    }
  });

  it('offers no product link without catalog:read; the rest of the identity stays', async () => {
    install(quote(), () => Promise.resolve({ data: catalog(2) }));
    await shown(['rfqs:handle']);
    await waitFor(() => expect(within(lineRow('Brass lamp')).getByText('LMP-01-BLU')).toBeInTheDocument());
    expect(within(linesTable()).queryAllByRole('link')).toHaveLength(0);
    expect(lineRow('Brass lamp').querySelector('img')).not.toBeNull();
  });

  it('shows the description, labelled, after the unchanged customer note', async () => {
    install(quote(), () => Promise.resolve({ data: catalog(0) }));
    await shown();
    const identity = lineRow('Brass lamp').cells[0]!;
    // The customer's note is labelled as theirs, apart from the representative's description.
    const note = identity.querySelector('[data-line-note]')!;
    expect(note.textContent).toBe(`${en('quoteLines.description.customerNoteLabel')}: Deliver in May`);
    const description = identity.querySelector('[data-line-description]')!;
    expect(description.textContent).toBe(`${en('quoteLines.description.label')}: Brass finish, as sampled`);
    expect(note.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('places separators at their positions, an empty group shown with its separator and the customer cue', async () => {
    install(quote(), () => Promise.resolve({ data: catalog(0) }));
    await shown();
    expect(rowSequence()).toEqual([
      'h:Hall',
      'l:Brass lamp',
      's:Cabling',
      'l:Flat cable',
      'sum',
      'h:Later phase',
      's:Phase two',
      `h:${en('lineGroups.ungrouped')}`,
      's:Spares',
      'l:Retired spot',
      'l:Secret lamp',
      'sum',
    ]);
    const cue = en('quoteLines.separator.hiddenEmptyGroup');
    const separators = [...linesTable().querySelectorAll('tr[data-separator]')];
    expect(separators.map((row) => row.textContent?.includes(cue))).toEqual([false, true, false]);
  });

  it('the per-kind summary: priced lines only in value, unpriced in quantity, hidden lines Unclassified', async () => {
    // Secret lamp unpriced, with a desired price the summary must not take as a value (A-06).
    const lines = PRICED.map((line) => (line.name === 'Secret lamp' ? { ...line, agreed: null, desired: 99 } : line));
    install(quote(lines), () => Promise.resolve({ data: catalog(0) }));
    await shown();
    const summary = await screen.findByRole('table', { name: en('quoteLines.kindSummary.title') });
    const rows = [...summary.querySelectorAll('tbody tr, tfoot tr')].map((row) =>
      [...row.querySelectorAll('th, td')].map((cell) => cell.textContent),
    );
    expect(rows).toEqual([
      ['Lamps', '2', '20.00 PLN'],
      ['Cables', '4', '10.00 PLN'],
      [en('quoteLines.kindSummary.unclassified'), '4', '1.00 PLN'],
      [en('quoteLines.kindSummary.total'), '10', '31.00 PLN'],
    ]);
  });

  it('shows no per-kind summary while no kind attribute resolves', async () => {
    install(quote(), () => Promise.resolve({ data: catalog(2, false) }));
    await shown();
    await waitFor(() => expect(within(lineRow('Brass lamp')).getByText('LMP-01-BLU')).toBeInTheDocument());
    expect(screen.queryByRole('table', { name: en('quoteLines.kindSummary.title') })).toBeNull();
  });

  it.each([
    ['fails', () => Promise.reject(new Error('network down'))],
    ['answers an unexpected shape', () => Promise.resolve({ data: { columns: 'x' } })],
    ['is still loading', () => new Promise<never>(() => undefined)],
  ])('while the line catalogue %s, the quote stays readable: lines, prices and totals', async (_label, answer) => {
    install(quote(), answer);
    await shown();
    expect(linesTable().tHead!.rows[0]!.cells).toHaveLength(BASE_COLUMNS);
    expect(within(lineRow('Brass lamp')).getByText('20.00 PLN')).toBeInTheDocument();
    // The gross is written twice in the DOM since the review round: beside its label below `md`, in the
    // sticky total cell from `md` (CSS shows one); jsdom applies no CSS, so both are found.
    expect(within(linesTable().tFoot!).getAllByText('40.00 PLN').length).toBeGreaterThan(0);
    expect(rowSequence()).toContain('s:Cabling');
    expect(screen.queryByRole('table', { name: en('quoteLines.kindSummary.title') })).toBeNull();
  });

  it('a failed line catalogue says so without a raw error, and Retry reads it again', async () => {
    let failing = true;
    install(quote(), () => (failing ? Promise.reject(new Error('ECONNRESET 10.0.0.1')) : Promise.resolve({ data: catalog(2) })));
    await shown();
    await screen.findByText(en('quoteLines.catalog.unavailable'));
    expect(screen.queryByText(/ECONNRESET/)).toBeNull();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: en('quoteLines.catalog.retry') }));
    await waitFor(() => expect(within(lineRow('Brass lamp')).getByText('LMP-01-BLU')).toBeInTheDocument());
    expect(screen.queryByText(en('quoteLines.catalog.unavailable'))).toBeNull();
  });

  // Defect: Retry unmounted the moment the read started, so keyboard focus fell to the page body and
  // the representative had to find the table again from the top.
  it('Retry keeps focus while the read it started loads, and focus stays near when it answers', async () => {
    let failing = true;
    let release: (() => void) | null = null;
    install(quote(), () =>
      failing
        ? Promise.reject(new Error('down'))
        : new Promise((resolve) => {
            release = () => resolve({ data: catalog(2) });
          }),
    );
    await shown();
    const retry = await screen.findByRole('button', { name: en('quoteLines.catalog.retry') });
    failing = false;
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(release).not.toBeNull());
    expect(document.activeElement).toBe(retry);
    await act(async () => release!());
    await waitFor(() => expect(within(lineRow('Brass lamp')).getByText('LMP-01-BLU')).toBeInTheDocument());
    expect(document.activeElement).not.toBe(document.body);
  });
});
