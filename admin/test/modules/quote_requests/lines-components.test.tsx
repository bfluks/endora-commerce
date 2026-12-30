import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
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
const { useAccessorySuggestions } = await import(
  '../../../../packages/modules/quote_requests/src/admin/lines/useAccessorySuggestions'
);
const { AccessorySuggestions } = await import('../../../../packages/modules/quote_requests/src/admin/lines/AccessorySuggestions');
const { LineTableScroll } = await import('../../../../packages/modules/quote_requests/src/admin/lines/QuoteLinesReadTable');

const BUNDLE_EN = JSON.parse(
  readFileSync(resolve(process.cwd(), '../packages/modules/quote_requests/i18n/en.json'), 'utf8'),
) as Record<string, string>;
/** The shipped English text of a key; a missing key fails the test rather than matching `undefined`. */
function en(key: string): string {
  const value = BUNDLE_EN[key];
  if (value === undefined) throw new Error(`no quote_requests key ${key}`);
  return value;
}
/** The shipped English text of a key with its `{placeholders}` filled. */
function enWith(key: string, params: Record<string, string | number>): string {
  return en(key).replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name]));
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

  // Defect: two lines of one product in different variants had links with the same name, so a
  // screen reader user could not tell which line a link opened from.
  it('names the product link with the variant, so each line’s link is told apart', () => {
    mount(
      inRow(
        <>
          <LineIdentityCell productId={PRODUCT} name="Lamp" variantLabel="Blue" entry={FULL} />
          <LineIdentityCell productId={PRODUCT} name="Lamp" variantLabel="Red" entry={FULL} />
        </>,
      ),
    );
    const names = screen.getAllByRole('link').map((link) => link.getAttribute('aria-label'));
    expect(names).toEqual([
      enWith('quoteLines.identity.openProduct', { name: 'Lamp (Blue)' }),
      enWith('quoteLines.identity.openProduct', { name: 'Lamp (Red)' }),
    ]);
  });

  // Defect: a thumbnail URL that answers 404 left a broken-image box where the placeholder belongs.
  it('falls back to the placeholder when the thumbnail fails to load', () => {
    const { container } = mount(inRow(<LineIdentityCell productId={PRODUCT} name="Lamp" entry={FULL} />));
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-thumbnail-placeholder]')).not.toBeNull();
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
  function Editor(props: { initial: string; showErrors?: boolean; error?: string }): ReactNode {
    const [title, setTitle] = useState(props.initial);
    return (
      <SeparatorRow
        mode="edit"
        title={title}
        onTitleChange={setTitle}
        onRemove={() => undefined}
        handle={<button type="button">drag</button>}
        showErrors={props.showErrors ?? false}
        {...(props.error !== undefined ? { error: props.error } : {})}
      />
    );
  }

  it('shows the caller’s error (a server refusal of this separator) on the title, over its own rule', () => {
    mount(<Editor initial="Cables" error="Refused by the server" />);
    const input = screen.getByRole('textbox', { name: en('quoteLines.separator.titleLabel') });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(expect.stringContaining('Refused by the server'));
  });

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

  it('read mode: one cell spanning the given column count, with the empty-group cue when asked', () => {
    const { container } = mount(
      <table>
        <tbody>
          <SeparatorRow mode="read" title="Cables" columnCount={9} hiddenFromCustomer />
        </tbody>
      </table>,
    );
    // A heading cell: it heads the lines after it.
    const cells = container.querySelectorAll<HTMLElement>('td, th');
    expect(cells).toHaveLength(1);
    expect(cells[0]!.tagName).toBe('TH');
    expect(cells[0]).toHaveAttribute('scope', 'rowgroup');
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
      // Only unpriced lines: no figure, rather than a value of nothing.
      ['Cables', '3', '—'],
      [en('quoteLines.kindSummary.unclassified'), '2', '20.00 PLN'],
      [en('quoteLines.kindSummary.total'), '6', '25.50 PLN'],
    ]);
    expect(screen.getByText(enWith('quoteLines.kindSummary.unpricedLines', { count: 1 }))).toBeInTheDocument();
  });

  // Defect: on *Modify* a line just added, whose catalogue entry has not answered, was listed under
  // Unclassified — and always so for an admin without catalog:read.
  it('lists lines whose kind is not known yet in their own row, not under Unclassified', () => {
    mount(
      <KindSummary
        kind={kind}
        lines={[
          { quantity: 1, unitPrice: 5, kindValue: 'lamp' },
          { quantity: 4, unitPrice: 2, kindValue: undefined },
        ]}
        currency="PLN"
      />,
    );
    const table = screen.getByRole('table', { name: en('quoteLines.kindSummary.title') });
    expect(within(table).queryByRole('rowheader', { name: en('quoteLines.kindSummary.unclassified') })).toBeNull();
    const pending = within(table).getByRole('rowheader', { name: en('quoteLines.kindSummary.notClassifiedYet') }).closest('tr')!;
    expect([...pending.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual(['4', '8.00 PLN']);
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
    quote?: string | null;
    channel?: string;
  }): ReactNode {
    latest = useLineCatalog({
      quoteRequestId: props.quote === undefined ? QUOTE : props.quote,
      savedLines: props.saved,
      unsavedLines: props.unsaved,
      salesChannelId: props.channel,
    });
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

  // Defect: on the create screen the representative changes the sales channel; the unsaved lines kept
  // the old channel's thumbnails and visibility, never asked again, and a slow answer for the old
  // channel could land after the new one's.
  it('asks again on a channel change, and an answer for the old channel is ignored', async () => {
    const forChannel = (sku: string): QuoteLineCatalogEntry => ({ ...FULL, sku });
    const slow: Array<(value: unknown) => void> = [];
    postSpy.mockImplementation((_url: string, body: { salesChannelId?: string }) =>
      body.salesChannelId === 'ch-a'
        ? new Promise((resolve) => slow.push(resolve))
        : Promise.resolve(catalog({ [`${P(1)}:-`]: forChannel('FROM-B') })),
    );
    const unsaved = [{ productId: P(1), variantId: null }];
    const view = mount(<Probe quote={null} saved={[]} unsaved={unsaved} channel="ch-a" />, ['rfqs:handle', 'catalog:read']);
    await waitFor(() => expect(slow).toHaveLength(1));
    view.rerender(
      <MemoryRouter>
        <Probe quote={null} saved={[]} unsaved={unsaved} channel="ch-b" />
      </MemoryRouter>,
    );
    await waitFor(() => expect(latest!.entryOf(P(1), null)?.sku).toBe('FROM-B'));
    expect(postSpy.mock.calls[1]![1]).toEqual({ salesChannelId: 'ch-b', lines: [{ productId: P(1), variantId: null }] });
    await act(async () => slow[0]!(catalog({ [`${P(1)}:-`]: forChannel('FROM-A') })));
    expect(latest!.entryOf(P(1), null)?.sku).toBe('FROM-B');
    expect(latest!.status).toBe('ready');
  });

  // Defect: a POST failed, the representative removed the failing line, and the screen kept saying
  // the product details could not be loaded, with a Retry that had nothing left to ask.
  it('clears a POST failure once the failed line is removed', async () => {
    postSpy.mockRejectedValue(new Error('network down'));
    const view = mount(<Probe quote={null} saved={[]} unsaved={[{ productId: P(1), variantId: null }]} />, [
      'rfqs:handle',
      'catalog:read',
    ]);
    await waitFor(() => expect(latest?.status).toBe('error'));
    view.rerender(
      <MemoryRouter>
        <Probe quote={null} saved={[]} unsaved={[]} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(latest?.status).toBe('ready'));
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

describe('AccessorySuggestions with useAccessorySuggestions (FR-017 – FR-019)', () => {
  const ROUTE = '/api/v1/admin/quote-requests/accessory-suggestions';
  const P = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const LAMP = { productId: P(1), name: 'Desk lamp', key: 'line-lamp' };
  const SHADE = { productId: P(2), name: 'Floor lamp', key: 'line-shade' };
  const BULB = { id: P(11), sku: 'BLB-E27', name: 'Bulb E27', slug: 'bulb-e27' };
  const CABLE = { id: P(12), sku: 'CBL-2M', name: 'Cable 2 m', slug: 'cable-2m' };
  const reply = (suggestions: Array<{ product: typeof BULB; suggestedBy: string[] }>) => ({ data: { suggestions } });
  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  type Source = { productId: string; name: string; key?: string };
  let suggestions: ReturnType<typeof useAccessorySuggestions> | null = null;
  const onAdd = vi.fn();

  /**
   * A caller like *Modify* or the create screen: a pick asks for suggestions for what it added; a
   * line added from the panel does not (the documented contract of `onAdd`).
   */
  function Editor(props: { initialLines?: Source[]; scope?: string; panelScope?: string; withReturnFocus?: boolean }): ReactNode {
    const [lines, setLines] = useState<Source[]>(props.initialLines ?? []);
    const pickRef = useRef<HTMLButtonElement>(null);
    suggestions = useAccessorySuggestions();
    const addLines = (added: Source[], fromPanel = false): void => {
      setLines((current) => [...current, ...added]);
      if (!fromPanel) suggestions!.suggest(added, props.scope === undefined ? undefined : { scope: props.scope });
    };
    return (
      <div>
        <input aria-label="caller field" />
        <button type="button" ref={pickRef} onClick={() => addLines([LAMP, SHADE])}>
          pick lamp and shade
        </button>
        <button type="button" onClick={() => addLines([{ productId: BULB.id, name: BULB.name }])}>
          pick bulb
        </button>
        <button type="button" onClick={() => addLines([SHADE])}>
          pick shade
        </button>
        <ul aria-label="quote lines">
          {lines.map((line, index) => (
            <li key={index}>{line.name}</li>
          ))}
        </ul>
        <AccessorySuggestions
          state={suggestions}
          lines={lines}
          scope={props.panelScope}
          returnFocusRef={props.withReturnFocus ? pickRef : undefined}
          onAdd={(addition) => {
            onAdd(addition);
            addLines([{ productId: addition.accessory.id, name: addition.accessory.name }], true);
          }}
        />
      </div>
    );
  }

  const panel = (): HTMLElement => screen.getByRole('region', { name: en('quoteLines.accessories.title') });
  const itemOf = (name: string): HTMLElement => within(panel()).getByText(name).closest('li')!;

  beforeEach(() => {
    suggestions = null;
    onAdd.mockReset();
  });

  // Defect: the batch is asked per product (N requests), an accessory of two products is listed twice,
  // or "suggested by" shows ids, and the "already on the quote" marker is computed once and goes stale.
  it('asks once for the batch, lists each accessory once with its suggesters by name, and marks those on the quote as the lines change', async () => {
    postSpy.mockResolvedValue(reply([{ product: BULB, suggestedBy: [P(1), P(2)] }, { product: CABLE, suggestedBy: [P(2)] }]));
    mount(<Editor initialLines={[{ productId: BULB.id.toUpperCase(), name: 'Bulb E27' }]} />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));

    await waitFor(() => expect(within(panel()).getAllByRole('listitem')).toHaveLength(2));
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith(ROUTE, { productIds: [P(1), P(2)] });
    expect(within(itemOf('Bulb E27')).getByText(enWith('quoteLines.accessories.suggestedBy', { names: 'Desk lamp, Floor lamp' }))).toBeInTheDocument();
    expect(within(itemOf('Bulb E27')).getByText(en('quoteLines.accessories.alreadyOnQuote'))).toBeInTheDocument();
    expect(within(itemOf('Cable 2 m')).queryByText(en('quoteLines.accessories.alreadyOnQuote'))).toBeNull();

    // The cable is added from the panel: it is now on the quote, and the marker follows.
    fireEvent.click(within(itemOf('Cable 2 m')).getByRole('button', { name: enWith('quoteLines.accessories.addNamed', { name: 'Cable 2 m' }) }));
    expect(within(itemOf('Cable 2 m')).getByText(en('quoteLines.accessories.alreadyOnQuote'))).toBeInTheDocument();
  });

  // Defect: the quantity field is ignored, the accessory is placed after the wrong line (the last
  // suggester, or none), or an invalid quantity is sent and refused by the server at save.
  it('Add hands over the accessory, its quantity and the first suggester; an invalid quantity adds nothing', async () => {
    postSpy.mockResolvedValue(reply([{ product: BULB, suggestedBy: [P(2), P(1)] }]));
    mount(<Editor />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    await waitFor(() => expect(within(panel()).getAllByRole('listitem')).toHaveLength(1));

    const quantity = within(panel()).getByRole('spinbutton', { name: enWith('quoteLines.accessories.quantity', { name: 'Bulb E27' }) });
    const add = within(panel()).getByRole('button', { name: enWith('quoteLines.accessories.addNamed', { name: 'Bulb E27' }) });
    expect(quantity).toHaveValue(1);
    fireEvent.change(quantity, { target: { value: '0' } });
    fireEvent.click(add);
    expect(onAdd).not.toHaveBeenCalled();
    expect(quantity).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(quantity, { target: { value: '3' } });
    fireEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith({ accessory: BULB, quantity: 3, firstSuggester: SHADE });
  });

  // Defect: the hook remembered a product added from the panel and silently left it out of the next
  // batch, so the representative who later picked that product in the picker got no suggestions for it.
  it('a product added from the panel and later picked in the picker gets its suggestions', async () => {
    postSpy.mockResolvedValue(reply([{ product: BULB, suggestedBy: [P(1)] }]));
    mount(<Editor />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    await waitFor(() => expect(within(panel()).getAllByRole('listitem')).toHaveLength(1));
    fireEvent.click(within(itemOf('Bulb E27')).getByRole('button', { name: enWith('quoteLines.accessories.addNamed', { name: 'Bulb E27' }) }));

    fireEvent.click(screen.getByRole('button', { name: 'pick bulb' }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
    expect(postSpy.mock.calls[1]).toEqual([ROUTE, { productIds: [BULB.id] }]);
  });

  // Defect: Dismiss unmounts the button that had focus, and focus falls to the page body, so a
  // keyboard user starts over from the top of the page.
  it('after Dismiss, focus goes to the given target, else to the panel’s place in the page', async () => {
    postSpy.mockResolvedValue(reply([{ product: BULB, suggestedBy: [P(1)] }]));
    const dismissNow = async (): Promise<void> => {
      fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
      await waitFor(() => expect(within(panel()).getAllByRole('listitem')).toHaveLength(1));
      const button = within(panel()).getByRole('button', { name: en('quoteLines.accessories.dismiss') });
      button.focus();
      fireEvent.click(button);
    };
    const first = mount(<Editor withReturnFocus />, ['rfqs:handle', 'catalog:read']);
    await dismissNow();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'pick lamp and shade' }));
    first.unmount();

    const { container } = mount(<Editor />, ['rfqs:handle', 'catalog:read']);
    await dismissNow();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(container.querySelector('[data-accessory-suggestions]'));
  });

  // Defect: an accessory added from the panel asks for its own accessories, replacing the list the
  // representative is working through (a caller following the `onAdd` contract asks nothing).
  it('an accessory added from the panel asks for no further suggestions, and the list stays', async () => {
    postSpy.mockResolvedValue(reply([{ product: BULB, suggestedBy: [P(1)] }, { product: CABLE, suggestedBy: [P(1)] }]));
    mount(<Editor />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    await waitFor(() => expect(within(panel()).getAllByRole('listitem')).toHaveLength(2));

    fireEvent.click(within(itemOf('Bulb E27')).getByRole('button', { name: enWith('quoteLines.accessories.addNamed', { name: 'Bulb E27' }) }));
    await act(async () => {});
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(within(panel()).getAllByRole('listitem')).toHaveLength(2);
    expect(within(screen.getByRole('list', { name: 'quote lines' })).getByText('Bulb E27')).toBeInTheDocument();

    // A later pick of an ordinary product is asked again.
    fireEvent.click(screen.getByRole('button', { name: 'pick shade' }));
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(2));
    expect(postSpy.mock.calls[1]).toEqual([ROUTE, { productIds: [P(2)] }]);
  });

  // Defect: a slow answer for the first batch lands after the second batch's and replaces it, or an
  // answer arriving after Dismiss reopens the panel.
  it('a late answer for an older batch does not replace the newer one, and none reopens a dismissed panel', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    postSpy.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    mount(<Editor />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    fireEvent.click(screen.getByRole('button', { name: 'pick shade' }));
    await act(async () => second.resolve(reply([{ product: CABLE, suggestedBy: [P(2)] }])));
    await act(async () => first.resolve(reply([{ product: BULB, suggestedBy: [P(1)] }])));
    expect(within(panel()).getByText('Cable 2 m')).toBeInTheDocument();
    expect(within(panel()).queryByText('Bulb E27')).toBeNull();

    const third = deferred<unknown>();
    postSpy.mockReturnValueOnce(third.promise);
    fireEvent.click(screen.getByRole('button', { name: 'pick shade' }));
    fireEvent.click(within(panel()).getByRole('button', { name: en('quoteLines.accessories.dismiss') }));
    await act(async () => third.resolve(reply([{ product: BULB, suggestedBy: [P(2)] }])));
    expect(screen.queryByRole('region', { name: en('quoteLines.accessories.title') })).toBeNull();
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Desk lamp', 'Floor lamp', 'Floor lamp', 'Floor lamp']);
  });

  // Defect: the panel steals focus from the field the representative is typing in, announces nothing
  // (or through a live region created already holding its message), shows the server's error code,
  // or offers no way to ask again after a failure.
  it('announces loading, failure and the result through a status region mounted beforehand, keeps focus, and Retry asks again', async () => {
    const failing = deferred<unknown>();
    postSpy
      .mockReturnValueOnce(failing.promise)
      .mockResolvedValueOnce(reply([{ product: BULB, suggestedBy: [P(1)] }]));
    mount(<Editor />, ['rfqs:handle', 'catalog:read']);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(/^$/);

    const field = screen.getByRole('textbox', { name: 'caller field' });
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    field.focus();
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toHaveTextContent(en('quoteLines.accessories.loading'));

    await act(async () => failing.reject(Object.assign(new Error('INTERNAL_SERVER_ERROR'), { code: 'INTERNAL_SERVER_ERROR', status: 500 })));
    expect(status).toHaveTextContent(en('quoteLines.accessories.unavailable'));

    fireEvent.click(within(panel()).getByRole('button', { name: en('quoteLines.accessories.retry') }));
    await waitFor(() => expect(within(panel()).getAllByRole('listitem')).toHaveLength(1));
    expect(postSpy.mock.calls[1]).toEqual([ROUTE, { productIds: [P(1), P(2)] }]);
    expect(status).toHaveTextContent(enWith('quoteLines.accessories.count', { count: 1 }));
    expect(document.activeElement).toBe(field);
  });

  // Defect (review round): *Retry* unmounts while the panel loads, and the focus it had fell to the page.
  it('keeps the focus in the panel, on its named region, when Retry is activated from the keyboard', async () => {
    const failing = deferred<unknown>();
    postSpy.mockReturnValueOnce(failing.promise).mockReturnValueOnce(new Promise(() => undefined));
    mount(<Editor />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    await act(async () => failing.reject(new Error('down')));
    const retry = within(panel()).getByRole('button', { name: en('quoteLines.accessories.retry') });
    retry.focus();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(panel());
  });

  // Defect: a batch with no accessory showed an empty panel (title, *Dismiss*, a sentence), where
  // US4 scenario 5 shows no suggestion at all. Nothing is visible; the status region, mounted while
  // loading was announced, says "none" to a screen reader only, so "none" is not "still loading".
  it('shows nothing visible when the batch has no accessory, and only announces it', async () => {
    postSpy.mockResolvedValue(reply([]));
    mount(<Editor />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(en('quoteLines.accessories.empty')));
    expect(screen.getByRole('status')).toHaveClass('sr-only');
    expect(screen.queryByRole('region', { name: en('quoteLines.accessories.title') })).toBeNull();
    expect(screen.queryByRole('heading', { name: en('quoteLines.accessories.title') })).toBeNull();
    expect(screen.queryByRole('button', { name: en('quoteLines.accessories.dismiss') })).toBeNull();
    expect(document.querySelector('[data-accessory-suggestions]')?.className ?? '').not.toMatch(/\bborder\b/);
  });

  // Defect: without catalog:read the route answers 403 and the panel shows an error after every add.
  it('without catalog:read asks nothing and shows nothing', async () => {
    mount(<Editor />, ['rfqs:handle']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    await act(async () => {});
    expect(postSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: en('quoteLines.accessories.title') })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  // Defect: a batch over the route's 200-id limit is sent whole and refused with a 400, or its
  // halves are listed separately so an accessory of products in both appears twice.
  it('splits a batch over 200 products and merges the answers', async () => {
    postSpy.mockImplementation((_url: string, body: { productIds: string[] }) =>
      Promise.resolve(reply([{ product: BULB, suggestedBy: [body.productIds[0]!] }])),
    );
    function Big(): ReactNode {
      const state = useAccessorySuggestions();
      return (
        <>
          <button
            type="button"
            onClick={() => state.suggest(Array.from({ length: 201 }, (_, i) => ({ productId: P(100 + i), name: `Product ${i}` })))}
          >
            pick many
          </button>
          <AccessorySuggestions state={state} lines={[]} onAdd={onAdd} />
        </>
      );
    }
    mount(<Big />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick many' }));
    await waitFor(() => expect(within(panel()).getAllByRole('listitem')).toHaveLength(1));
    expect(postSpy.mock.calls.map((call) => (call[1] as { productIds: string[] }).productIds.length)).toEqual([200, 1]);
    expect(within(panel()).getByText(enWith('quoteLines.accessories.suggestedBy', { names: 'Product 0, Product 200' }))).toBeInTheDocument();
  });

  // Defect: on *Modify* every section renders the panel, so the batch added in one group shows its
  // suggestions under every group.
  it('shows the batch only in the panel of the scope it was asked for', async () => {
    postSpy.mockResolvedValue(reply([{ product: BULB, suggestedBy: [P(1)] }]));
    mount(<Editor scope="group-a" panelScope="group-b" />, ['rfqs:handle', 'catalog:read']);
    fireEvent.click(screen.getByRole('button', { name: 'pick lamp and shade' }));
    await waitFor(() => expect(suggestions?.status).toBe('ready'));
    expect(screen.queryByRole('region', { name: en('quoteLines.accessories.title') })).toBeNull();
  });
});

describe('LineTableScroll', () => {
  /** The scroll container with a recorded `scrollLeft` (jsdom does not scroll). */
  function scrollContainer(): { node: HTMLElement; writes: number[] } {
    const node = document.querySelector<HTMLElement>('.b2b-table-scroll')!;
    const writes: number[] = [];
    let left = 120;
    Object.defineProperty(node, 'scrollLeft', {
      configurable: true,
      get: () => left,
      set: (value: number) => {
        writes.push(value);
        left = value;
      },
    });
    return { node, writes };
  }

  // Defect: focus inside a portal rendered from a cell — the *Move to group* menu — bubbles through
  // React to the container, and the container scrolled sideways for an element that is not in it.
  it('does not scroll for focus inside a portal opened from the table', () => {
    mount(
      <LineTableScroll label="Lines">
        <table>
          <tbody>
            <tr>
              <td>
                <input aria-label="in the table" />
                {createPortal(<button type="button">in a menu</button>, document.body)}
              </td>
            </tr>
          </tbody>
        </table>
      </LineTableScroll>,
    );
    const { writes } = scrollContainer();
    screen.getByRole('button', { name: 'in a menu' }).focus();
    expect(writes).toEqual([]);
    // A field of the table itself is still revealed (jsdom measures every box at 0, left of the margin).
    screen.getByRole('textbox', { name: 'in the table' }).focus();
    expect(writes.length).toBeGreaterThan(0);
  });

  // Defect: *Split line* going away narrows the actions column while the table keeps its size, and the
  // line total stayed placed by the old width, over the column beside it.
  it('measures again when a sticky header cell alone changes size, also one drawn anew', () => {
    const instances: Array<{ run: () => void; targets: Set<Element> }> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly entry: { run: () => void; targets: Set<Element> };
        constructor(callback: () => void) {
          this.entry = { run: callback, targets: new Set() };
          instances.push(this.entry);
        }
        observe(target: Element): void {
          this.entry.targets.add(target);
        }
        unobserve(target: Element): void {
          this.entry.targets.delete(target);
        }
        disconnect(): void {
          this.entry.targets.clear();
        }
      },
    );
    /** What a browser does: the observers of this element run. */
    const resized = (element: Element): void => act(() => instances.filter((i) => i.targets.has(element)).forEach((i) => i.run()));
    const widthOf = (element: Element, width: number): void => {
      element.getBoundingClientRect = (): DOMRect => ({ width }) as DOMRect;
    };
    function Host(): ReactNode {
      const [head, setHead] = useState(0);
      return (
        <>
          <button type="button" onClick={(): void => setHead((n) => n + 1)}>
            redraw the head
          </button>
          <LineTableScroll label="Lines">
            <table>
              <thead key={head}>
                <tr>
                  <th data-sticky-end="">Total</th>
                  <th data-sticky-actions="">Actions</th>
                </tr>
              </thead>
            </table>
          </LineTableScroll>
        </>
      );
    }
    try {
      mount(<Host />);
      const container = document.querySelector<HTMLElement>('.b2b-table-scroll')!;
      const actions = (): Element => screen.getByRole('columnheader', { name: 'Actions' });
      widthOf(actions(), 121);
      resized(actions());
      expect(container.style.getPropertyValue('--lines-actions-width')).toBe('121px');
      widthOf(actions(), 72);
      resized(actions());
      expect(container.style.getPropertyValue('--lines-actions-width')).toBe('72px');

      fireEvent.click(screen.getByRole('button', { name: 'redraw the head' }));
      widthOf(actions(), 90);
      resized(actions());
      expect(container.style.getPropertyValue('--lines-actions-width')).toBe('90px');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Defect (third review round): focus given by a mouse press scrolled the page (and the table)
  // in the middle of the click, so a click near the bottom edge on *Remove* or *Split line*
  // released over another element and never fired.
  it('does not scroll for focus given by a pointer press; keyboard and programmatic focus still do', async () => {
    mount(
      <LineTableScroll label="Lines">
        <table>
          <tbody>
            <tr>
              <td>
                <button type="button" style={{ scrollMarginBottom: '192px' }}>
                  Remove
                </button>
                <input aria-label="quantity" style={{ scrollMarginBottom: '192px' }} />
              </td>
            </tr>
          </tbody>
        </table>
      </LineTableScroll>,
    );
    const { writes } = scrollContainer();
    const scroller = document.scrollingElement ?? document.documentElement;
    const scrollBy = vi.fn();
    Object.defineProperty(scroller, 'scrollBy', { configurable: true, value: scrollBy });
    // jsdom measures every box at 0: the fields sit across the bottom edge of the 768 px window,
    // as a row near the bottom edge does, and left of the container's (0-wide) visible part.
    const below = { top: 740, bottom: 772, left: -40, right: -8, width: 32, height: 32, x: -40, y: 740 } as DOMRect;
    const button = screen.getByRole('button', { name: 'Remove' });
    const input = screen.getByRole('textbox', { name: 'quantity' });
    for (const element of [button, input]) element.getBoundingClientRect = (): DOMRect => ({ ...below, toJSON: () => below });
    const frame = async (): Promise<void> => {
      await act(async () => {
        await new Promise((done) => requestAnimationFrame(() => done(undefined)));
      });
    };

    fireEvent.pointerDown(button);
    button.focus();
    await frame();
    expect(scrollBy).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    fireEvent.pointerUp(window);
    fireEvent.click(button);

    // The keyboard (or a script) moves focus: revealed as before.
    input.focus();
    await frame();
    expect(scrollBy).toHaveBeenCalled();
    expect(writes.length).toBeGreaterThan(0);

    // A cancelled press clears the flag too.
    scrollBy.mockClear();
    fireEvent.pointerDown(input);
    fireEvent.pointerCancel(window);
    button.focus();
    await frame();
    expect(scrollBy).toHaveBeenCalled();
  });
});

describe('sticky-columns (sixth review round)', () => {
  // Defect: the table is border-collapse, so an engine that paints a positioned cell over the
  // collapsed borders (its background reaching under its half of the border) broke every 1 px row
  // divider under the sticky, opaque cells, at rest, on hover and while scrolled sideways.
  it('clips every sticky cell’s background, hover included, to its padding box, so the row dividers run through', async () => {
    const columns = await import('../../../../packages/modules/quote_requests/src/admin/lines/sticky-columns');
    for (const name of ['STICKY_START_CELL', 'STICKY_END_CELL', 'STICKY_ACTIONS_CELL', 'STICKY_END_BEFORE_ACTIONS_CELL'] as const) {
      expect(columns[name].split(/\s+/), name).toContain('bg-clip-padding');
    }
  });

  // Defect: the create screen's group name and separator title were `w-fit` (about 210–236 px from
  // 768 to 1366 px) against about 460–488 px on Modify, which had its own class.
  it('gives both editors’ spanning rows one class: comfortable, and never wider than the visible table', async () => {
    const columns = await import('../../../../packages/modules/quote_requests/src/admin/lines/sticky-columns');
    expect(columns.STICKY_SPAN_EDIT_CONTENT).toBe('sticky left-2 w-[min(40rem,calc(var(--lines-viewport,100%)-1rem))]');
    for (const page of ['RfqCreatePage.tsx', 'RfqDetail.tsx']) {
      const source = readFileSync(resolve(process.cwd(), `../packages/modules/quote_requests/src/admin/pages/${page}`), 'utf8');
      expect(source, page).not.toMatch(/spanContentClassName=\{STICKY_SPAN_CONTENT\}|cn\('px-2', STICKY_SPAN_CONTENT\)|const SPAN_EDIT_CONTENT/);
      expect(source.match(/STICKY_SPAN_EDIT_CONTENT/g)?.length ?? 0, page).toBeGreaterThanOrEqual(3);
    }
  });
});
