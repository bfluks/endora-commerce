import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useState, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { QuoteLineCatalog, QuoteLineCatalogEntry } from '@endora-commerce/contracts';
import { QUOTE_LINE_CATALOG_NEUTRAL_ENTRY } from '@endora-commerce/contracts';
import { adminSession, renderWithSession } from '../../helpers/render-with-session';

/**
 * `specs/208-quote-line-editing/` T066 — the quote line pieces the read view, *Modify* and the
 * create screen share (`QR/src/admin/lines/`), and the line-catalogue hook behind them.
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

const { LineIdentityCell } = await import('../../../../packages/modules/quote_requests/src/admin/lines/LineIdentityCell');
const { LineAttributeCells } = await import('../../../../packages/modules/quote_requests/src/admin/lines/LineAttributeCells');
const { LineDescriptionField } = await import('../../../../packages/modules/quote_requests/src/admin/lines/LineDescriptionField');
const { SeparatorRow } = await import('../../../../packages/modules/quote_requests/src/admin/lines/SeparatorRow');
const { KindSummary } = await import('../../../../packages/modules/quote_requests/src/admin/lines/KindSummary');
const { useLineCatalog } = await import('../../../../packages/modules/quote_requests/src/admin/lines/useLineCatalog');

const BUNDLE_EN = JSON.parse(
  readFileSync(resolve(process.cwd(), '../packages/modules/quote_requests/i18n/en.json'), 'utf8'),
) as Record<string, string>;
/** The shipped English text of a key; a missing key fails the test rather than matching `undefined`. */
function en(key: string): string {
  const value = BUNDLE_EN[key];
  if (value === undefined) throw new Error(`no quote_requests key ${key}`);
  return value;
}
const BUNDLE = { quote_requests: BUNDLE_EN };

const PRODUCT = '00000000-0000-4000-8000-0000000000e1';
const VARIANT = '00000000-0000-4000-8000-0000000000e2';

const FULL: QuoteLineCatalogEntry = {
  exists: true,
  sku: 'LMP-01-BLU',
  thumbnailUrl: 'https://cdn.example.test/lamp.jpg',
  values: { finish: 'Matt', voltage: null },
  kindValue: 'lamp',
};

function mount(ui: ReactNode, permissions: readonly string[] = ['*']): ReturnType<typeof renderWithSession> {
  return renderWithSession(<MemoryRouter>{ui}</MemoryRouter>, {
    session: adminSession({ permissions }),
    bundle: BUNDLE,
  });
}

const inRow = (cells: ReactNode): ReactNode => (
  <table>
    <tbody>
      <tr>{cells}</tr>
    </tbody>
  </table>
);

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
});

describe('LineIdentityCell', () => {
  it('shows the thumbnail, the code and a new-tab link to the product for an admin with catalog:read', () => {
    const { container } = mount(inRow(<LineIdentityCell productId={PRODUCT} name="Lamp" variantLabel="Blue" entry={FULL} />), [
      'rfqs:handle',
      'catalog:read',
    ]);
    const image = container.querySelector('img')!;
    expect(image).toHaveAttribute('src', 'https://cdn.example.test/lamp.jpg');
    expect(image).toHaveAttribute('alt', '');
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(image).toHaveAttribute('width', '40');
    expect(screen.getByText('LMP-01-BLU')).toBeInTheDocument();
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', `/catalog/products/${PRODUCT}`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('aria-label')).toMatch(/^Open Lamp .*\(opens in a new tab\)$/);
  });

  it('offers no product link without catalog:read, and keeps the rest', () => {
    const { container } = mount(inRow(<LineIdentityCell productId={PRODUCT} name="Lamp" entry={FULL} />), ['rfqs:handle']);
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.querySelector('img')).not.toBeNull();
    expect(screen.getByText('LMP-01-BLU')).toBeInTheDocument();
  });

  it.each([
    ['the neutral entry (deleted, or hidden from the admin)', QUOTE_LINE_CATALOG_NEUTRAL_ENTRY],
    ['an entry not answered yet', null],
  ])('renders %s with a placeholder, the stored name, no code and no link', (_label, entry) => {
    const { container } = mount(
      inRow(<LineIdentityCell productId={PRODUCT} name="Stored lamp name" entry={entry as QuoteLineCatalogEntry | null} />),
      ['*'],
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-thumbnail-placeholder]')).not.toBeNull();
    expect(screen.getByText('Stored lamp name')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText(/LMP/)).toBeNull();
  });

  it('keeps no product data of an entry marked as not existing, whatever it carries', () => {
    const leaky = { ...FULL, exists: false };
    const { container } = mount(
      inRow(
        <>
          <LineIdentityCell productId={PRODUCT} name="Lamp" entry={leaky} />
          <LineAttributeCells columns={[{ key: 'finish', label: 'Finish' }]} entry={leaky} />
        </>,
      ),
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText('LMP-01-BLU')).toBeNull();
    expect(screen.queryByText('Matt')).toBeNull();
  });
});

describe('LineAttributeCells', () => {
  const columns = [
    { key: 'voltage', label: 'Voltage' },
    { key: 'finish', label: 'Finish' },
    { key: 'colour', label: 'Colour' },
  ];

  it('one cell per configured column, in setting order; a null or missing value is an empty cell', () => {
    const { container } = mount(inRow(<LineAttributeCells columns={columns} entry={FULL} />));
    expect([...container.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual(['', 'Matt', '']);
  });

  it.each([
    ['not answered', null],
    ['neutral', QUOTE_LINE_CATALOG_NEUTRAL_ENTRY],
  ])('an entry %s still renders every column, empty', (_label, entry) => {
    const { container } = mount(inRow(<LineAttributeCells columns={columns} entry={entry as QuoteLineCatalogEntry | null} />));
    expect([...container.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual(['', '', '']);
  });
});

describe('LineDescriptionField', () => {
  function Field(props: { initial: string; error?: string }): ReactNode {
    const [value, setValue] = useState(props.initial);
    return <LineDescriptionField value={value} onChange={setValue} error={props.error ?? null} />;
  }

  it('is labelled apart from the customer note and says the customer sees it', () => {
    mount(<Field initial="" />);
    const field = screen.getByRole('textbox', { name: en('quoteLines.description.label') });
    expect(en('quoteLines.description.label')).not.toBe(en('quoteLines.description.customerNoteLabel'));
    expect(field).toHaveAccessibleDescription(expect.stringContaining(en('quoteLines.description.hint')));
  });

  it('shows the counter from 1800 characters, and the length message past 2000', () => {
    mount(<Field initial={'x'.repeat(1799)} />);
    expect(screen.queryByText('1799/2000')).toBeNull();
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'x'.repeat(1800) } });
    expect(screen.getByText('1800/2000')).toBeInTheDocument();
    expect(field).not.toHaveAttribute('aria-invalid');
    fireEvent.change(field, { target: { value: 'x'.repeat(2001) } });
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(expect.stringContaining('2000 characters'));
  });

  it("shows the caller's error (a server refusal) in its slot, linked to the field", () => {
    mount(<Field initial="short" error="Refused by the server." />);
    const field = screen.getByRole('textbox');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(expect.stringContaining('Refused by the server.'));
  });
});

describe('SeparatorRow', () => {
  function Editor(props: { initial: string; showErrors?: boolean }): ReactNode {
    const [title, setTitle] = useState(props.initial);
    return (
      <SeparatorRow
        mode="edit"
        title={title}
        onTitleChange={setTitle}
        onRemove={() => undefined}
        handle={<button type="button">drag</button>}
        showErrors={props.showErrors ?? false}
      />
    );
  }

  it('checks the title on blur: required, then at most 120 characters', () => {
    mount(<Editor initial="" />);
    const input = screen.getByRole('textbox', { name: en('quoteLines.separator.titleLabel') });
    expect(input).not.toHaveAttribute('aria-invalid');
    fireEvent.blur(input);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(expect.stringContaining(en('quoteLines.separator.titleRequired')));
    fireEvent.change(input, { target: { value: 'x'.repeat(120) } });
    expect(input).not.toHaveAttribute('aria-invalid');
    fireEvent.change(input, { target: { value: 'x'.repeat(121) } });
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows the error without a blur once the caller asks (a save attempt)', () => {
    mount(<Editor initial="  " showErrors />);
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('names its remove button and group by the title', () => {
    mount(<Editor initial="Lighting" />);
    expect(screen.getByRole('group', { name: 'Separator: Lighting' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove separator Lighting' })).toBeInTheDocument();
  });

  it('read mode: one cell spanning the given column count, with the empty-group cue when asked', () => {
    const { container } = mount(
      <table>
        <tbody>
          <SeparatorRow mode="read" title="Cables" columnCount={9} hiddenFromCustomer />
        </tbody>
      </table>,
    );
    const cells = container.querySelectorAll('td');
    expect(cells).toHaveLength(1);
    expect(cells[0]).toHaveAttribute('colspan', '9');
    expect(within(cells[0]!).getByText(en('quoteLines.separator.hiddenEmptyGroup'))).toBeInTheDocument();
  });
});

describe('KindSummary', () => {
  const kind: NonNullable<QuoteLineCatalog['kind']> = {
    key: 'kind',
    label: 'Kind',
    options: [
      { value: 'lamp', label: 'Lamps' },
      { value: 'cable', label: 'Cables' },
    ],
  };
  const lines = [
    { quantity: 2, unitPrice: 10, kindValue: null },
    { quantity: 3, unitPrice: null, kindValue: 'cable' },
    { quantity: 1, unitPrice: 5.5, kindValue: 'lamp' },
  ];

  it('is absent while no kind attribute resolves', () => {
    const { container } = mount(<KindSummary kind={null} lines={lines} currency="PLN" />);
    expect(container.querySelector('table')).toBeNull();
  });

  it('is a captioned table: kinds in option order, Unclassified last, the priced-lines total', () => {
    mount(<KindSummary kind={kind} lines={lines} currency="PLN" />);
    const table = screen.getByRole('table', { name: en('quoteLines.kindSummary.title') });
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ['Lamps', '1', '5.50 PLN'],
      ['Cables', '3', '0.00 PLN'],
      [en('quoteLines.kindSummary.unclassified'), '2', '20.00 PLN'],
      [en('quoteLines.kindSummary.pricedLinesTotal'), '6', '25.50 PLN'],
    ]);
  });
});

describe('useLineCatalog', () => {
  const QUOTE = '00000000-0000-4000-8000-0000000000f1';
  const catalog = (entries: Record<string, QuoteLineCatalogEntry>): { data: QuoteLineCatalog } => ({
    data: { columns: [{ key: 'finish', label: 'Finish' }], kind: null, entries },
  });

  let latest: ReturnType<typeof useLineCatalog> | null = null;
  function Probe(props: {
    saved: Array<{ productId: string; variantId: string | null; quantity: number }>;
    unsaved: Array<{ productId: string; variantId: string | null }>;
  }): ReactNode {
    latest = useLineCatalog({ quoteRequestId: QUOTE, savedLines: props.saved, unsavedLines: props.unsaved });
    return null;
  }
  const P = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('reads stored lines once per product set, and asks the POST only for unsaved keys not answered yet', async () => {
    getSpy.mockResolvedValue(catalog({ [`${PRODUCT}:${VARIANT}`]: FULL }));
    postSpy.mockImplementation((_url: string, body: { lines: Array<{ productId: string; variantId: string | null }> }) =>
      Promise.resolve(catalog(Object.fromEntries(body.lines.map((line) => [`${line.productId}:${line.variantId ?? '-'}`, FULL])))),
    );
    const saved = [{ productId: PRODUCT, variantId: VARIANT, quantity: 1 }];
    const view = mount(<Probe saved={saved} unsaved={[]} />, ['rfqs:handle', 'catalog:read']);
    await waitFor(() => expect(latest?.status).toBe('ready'));
    expect(latest!.entryOf(PRODUCT.toUpperCase(), VARIANT)).toEqual(FULL);
    const gets = getSpy.mock.calls.length;

    // A quantity edit on a stored line: no new read.
    view.rerender(
      <MemoryRouter>
        <Probe saved={[{ ...saved[0]!, quantity: 9 }]} unsaved={[{ productId: P(1), variantId: null }]} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(latest!.entryOf(P(1), null)).toEqual(FULL));
    expect(getSpy.mock.calls.length).toBe(gets);
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy.mock.calls[0]![1]).toEqual({ lines: [{ productId: P(1), variantId: null }] });

    // A second unsaved line: only it is asked.
    view.rerender(
      <MemoryRouter>
        <Probe saved={saved} unsaved={[{ productId: P(1), variantId: null }, { productId: P(2), variantId: null }]} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
    expect(postSpy.mock.calls[1]![1]).toEqual({ lines: [{ productId: P(2), variantId: null }] });
  });

  it('splits more than 200 unsaved keys into batches of at most 200', async () => {
    getSpy.mockResolvedValue(catalog({}));
    postSpy.mockImplementation((_url: string, body: { lines: Array<{ productId: string }> }) =>
      Promise.resolve(catalog(Object.fromEntries(body.lines.map((line) => [`${line.productId}:-`, FULL])))),
    );
    const unsaved = Array.from({ length: 201 }, (_, i) => ({ productId: P(100 + i), variantId: null }));
    mount(<Probe saved={[]} unsaved={unsaved} />, ['rfqs:handle', 'catalog:read']);
    await waitFor(() => expect(latest!.entryOf(P(300), null)).toEqual(FULL));
    expect(postSpy.mock.calls.map((call) => (call[1] as { lines: unknown[] }).lines.length)).toEqual([200, 1]);
  });

  it('does not ask the POST without catalog:read; the GET still answers the stored lines', async () => {
    getSpy.mockResolvedValue(catalog({ [`${PRODUCT}:-`]: FULL }));
    mount(<Probe saved={[{ productId: PRODUCT, variantId: null, quantity: 1 }]} unsaved={[{ productId: P(1), variantId: null }]} />, [
      'rfqs:handle',
    ]);
    await waitFor(() => expect(latest!.entryOf(PRODUCT, null)).toEqual(FULL));
    expect(postSpy).not.toHaveBeenCalled();
    expect(latest!.entryOf(P(1), null)).toBeNull();
  });

  it('a failed read reports error, and Retry asks again', async () => {
    getSpy.mockRejectedValueOnce(new Error('network down')).mockResolvedValue(catalog({ [`${PRODUCT}:-`]: FULL }));
    mount(<Probe saved={[{ productId: PRODUCT, variantId: null, quantity: 1 }]} unsaved={[]} />);
    await waitFor(() => expect(latest?.status).toBe('error'));
    expect(latest!.entryOf(PRODUCT, null)).toBeNull();
    act(() => latest!.retry());
    await waitFor(() => expect(latest?.status).toBe('ready'));
    expect(latest!.entryOf(PRODUCT, null)).toEqual(FULL);
  });
});
