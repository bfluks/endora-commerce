import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@endora-commerce/admin-kit/lib';
import type { QuoteLineCatalog } from '@endora-commerce/contracts';
import { BUNDLE, CHANNEL_ID, RESOLVE_URL, RFQ_ID, renderRfqDetail, rfqPayloadWithLines } from './rfq-reference-fixtures';

/**
 * `specs/208-quote-line-editing/` T069 (US1, US3 – US6; FR-001 – FR-003, FR-011 – FR-022, FR-027;
 * contracts/admin-ui.md §2 – §3) — the *Modify* tab's line editor: descriptions, separators, the
 * product picker with quantities, accessory suggestions, the line catalogue and the per-kind
 * summary, and the table layout they share with the read view.
 *
 * The bundles are the shipped `quote_requests` one and the passthrough `core` keys. The product
 * picker, the product browser and the custom fields are stubs: their own behaviour is
 * `admin/test/kit/`'s. Every assertion about what is saved reads the `PATCH` body.
 */

const getSpy = vi.fn();
const postSpy = vi.fn();
const patchSpy = vi.fn();

const stubs = vi.hoisted(() => ({
  /** What a line picker's button picks next. */
  pick: null as null | Record<string, unknown>,
  /** Every prop set the product browser was rendered with while open. */
  browser: [] as Array<Record<string, unknown>>,
  /** What the browser's confirm button confirms. */
  picks: [] as Array<Record<string, unknown>>,
}));

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: (...args: unknown[]) => postSpy(...args),
      put: vi.fn(),
      patch: (...args: unknown[]) => patchSpy(...args),
      delete: vi.fn(),
    },
  };
});

vi.mock('@endora-commerce/admin-kit/components', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/components')>(
    '@endora-commerce/admin-kit/components',
  );
  return {
    ...actual,
    CustomFieldValuesPanel: () => null,
    ProductPicker: (props: Record<string, unknown>): ReactNode => (
      <button
        type="button"
        id={props['id'] as string | undefined}
        aria-label={`pick ${String(props['value'])}`}
        onClick={(): void => {
          const next = stubs.pick;
          if (!next) return;
          (props['onChange'] as (id: string) => void)(String(next['id']));
          (props['onPickProduct'] as ((item: unknown) => void) | undefined)?.(next);
        }}
      />
    ),
    ProductBrowserDialog: (props: Record<string, unknown>): ReactNode => {
      if (!props['open']) return null;
      stubs.browser.push(props);
      return (
        <div role="dialog" aria-label={String(props['title'])}>
          <button type="button" onClick={(): void => void (props['onConfirm'] as (items: unknown) => void)(stubs.picks)}>
            confirm picks
          </button>
          <button type="button" onClick={(): void => (props['onCancel'] as () => void)()}>
            cancel picks
          </button>
        </div>
      );
    },
  };
});

const { RfqDetail } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqDetail');

const QR_EN = JSON.parse(
  readFileSync(resolve(process.cwd(), '../packages/modules/quote_requests/i18n/en.json'), 'utf8'),
) as Record<string, string>;
function en(key: string, values: Record<string, string | number> = {}): string {
  const value = QR_EN[key];
  if (value === undefined) throw new Error(`no quote_requests key ${key}`);
  return value.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
}
const EXTRA_CORE = ['productBrowser.marker.noFixedPrice', 'productBrowser.trigger.noPermission', 'rfq.detail.minimum.pieces'];
const SCREEN_BUNDLE = {
  ...BUNDLE,
  core: { ...BUNDLE['core'], ...Object.fromEntries(EXTRA_CORE.map((key) => [key, key])) },
  quote_requests: QR_EN,
};
const MARKER = 'productBrowser.marker.noFixedPrice';

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const G_HALL = uuid(901);
const G_EMPTY = uuid(902);
const P = { lamp: uuid(11), cable: uuid(12), bulb: uuid(13), clip: uuid(14), shade: uuid(15), dimmer: uuid(16) };
const LINE = { lamp: uuid(101), cable: uuid(102), bulb: uuid(103) };
const SEP = { cabling: uuid(301), phase: uuid(302), spares: uuid(303) };
const LINE_CATALOG_GET = `/api/v1/admin/quote-requests/${RFQ_ID}/line-catalog`;
const LINE_CATALOG_POST = '/api/v1/admin/quote-requests/line-catalog';
const SUGGESTIONS_URL = '/api/v1/admin/quote-requests/accessory-suggestions';

/**
 * *Hall*: Brass lamp, the separator *Cabling*, Flat cable. *Later phase*: no line, the separator
 * *Phase two*. Ungrouped: the separator *Spares*, then Spare bulb. Every line priced.
 */
function quote(overrides: { items?: Array<Record<string, unknown>> } = {}): Record<string, unknown> {
  const base = rfqPayloadWithLines([
    { id: LINE.lamp, productId: P.lamp, productName: 'Brass lamp', quantity: 2 },
    { id: LINE.cable, productId: P.cable, productName: 'Flat cable', quantity: 4 },
    { id: LINE.bulb, productId: P.bulb, productName: 'Spare bulb', quantity: 1 },
  ]);
  const extra: Record<string, Record<string, unknown>> = {
    [LINE.lamp]: { groupId: G_HALL, position: 0, agreedUnitPrice: 10, lineNote: 'Deliver in May', lineDescription: 'Brass finish' },
    [LINE.cable]: { groupId: G_HALL, position: 1, agreedUnitPrice: 2.5, lineNote: null, lineDescription: null },
    [LINE.bulb]: { groupId: null, position: 0, agreedUnitPrice: 1, lineNote: null, lineDescription: null },
  };
  return {
    ...base,
    itemGroups: [
      { id: G_HALL, name: 'Hall', position: 0 },
      { id: G_EMPTY, name: 'Later phase', position: 1 },
    ],
    items:
      overrides.items ??
      (base['items'] as Array<Record<string, unknown>>).map((item) => ({
        ...item,
        desiredUnitPrice: null,
        customerProposedUnitPrice: null,
        ...extra[item['id'] as string],
      })),
    separators: [
      { id: SEP.cabling, title: 'Cabling', groupId: G_HALL, lineIndex: 1, ordinal: 0 },
      { id: SEP.phase, title: 'Phase two', groupId: G_EMPTY, lineIndex: 0, ordinal: 0 },
      { id: SEP.spares, title: 'Spares', groupId: null, lineIndex: 0, ordinal: 0 },
    ],
  };
}

const COLUMNS4 = [
  { key: 'finish', label: 'Finish' },
  { key: 'voltage', label: 'Voltage' },
  { key: 'ip', label: 'IP rating' },
  { key: 'colour', label: 'Colour' },
];
const KIND: QuoteLineCatalog['kind'] = {
  key: 'kind',
  label: 'Kind',
  options: [
    { value: 'lamp', label: 'Lamps' },
    { value: 'cable', label: 'Cables' },
  ],
};
const entry = (sku: string, kindValue: string | null) => ({ exists: true, sku, thumbnailUrl: null, values: { finish: 'Brass' }, kindValue });

function savedCatalog(): QuoteLineCatalog {
  return {
    columns: COLUMNS4,
    kind: KIND,
    entries: {
      [`${P.lamp}:-`]: entry('LMP-01', 'lamp'),
      [`${P.cable}:-`]: entry('CBL-2', 'cable'),
      [`${P.bulb}:-`]: entry('BLB-9', null),
    },
  };
}

interface Serve {
  /** The quote the screen reads; a function to answer differently after a save. */
  quote?: () => Record<string, unknown>;
  /** Accessory suggestions per requested product id. */
  accessories?: Record<string, Array<{ id: string; sku: string; name: string }>>;
  /** Entries `POST line-catalog` answers; absent = never answers. */
  unsavedEntries?: Record<string, ReturnType<typeof entry>>;
}

/** While set, each price answer waits here until called (`null`: answered at once, unpriced). */
let heldPrices: Array<() => void> | null = null;

function serve(options: Serve = {}): void {
  heldPrices = null;
  const read = options.quote ?? ((): Record<string, unknown> => quote());
  getSpy.mockImplementation((url: string) => {
    if (url === `/api/v1/admin/quote-requests/${RFQ_ID}`) return Promise.resolve({ data: read() });
    if (url === LINE_CATALOG_GET) return Promise.resolve({ data: savedCatalog() });
    return Promise.resolve({ data: {} });
  });
  postSpy.mockImplementation((url: string, body: Record<string, unknown>) => {
    if (url === RESOLVE_URL) {
      const lines = (body['lines'] as Array<{ key: string }> | undefined) ?? [];
      if (heldPrices !== null) {
        const held = heldPrices;
        return new Promise((answer) => {
          held.push(() =>
            answer({ data: lines.map((line) => ({ key: line.key, price: { amount: '10.0000', currency: 'PLN' } })) }),
          );
        });
      }
      return Promise.resolve({ data: lines.map((line) => ({ key: line.key, price: null, explanation: { tier: null, precedenceVersion: 1 } })) });
    }
    if (url === LINE_CATALOG_POST) {
      if (!options.unsavedEntries) return new Promise(() => undefined);
      return Promise.resolve({ data: { columns: COLUMNS4, kind: KIND, entries: options.unsavedEntries } });
    }
    if (url === SUGGESTIONS_URL) {
      const ids = body['productIds'] as string[];
      const merged = new Map<string, { product: Record<string, string>; suggestedBy: string[] }>();
      for (const id of ids) {
        for (const product of options.accessories?.[id] ?? []) {
          const known = merged.get(product.id) ?? { product: { ...product, slug: product.sku.toLowerCase() }, suggestedBy: [] };
          known.suggestedBy.push(id);
          merged.set(product.id, known);
        }
      }
      return Promise.resolve({ data: { suggestions: [...merged.values()] } });
    }
    return Promise.resolve({ data: {} });
  });
}

async function openModify(options: Serve = {}, permissions: readonly string[] = ['rfqs:handle', 'catalog:read']): Promise<void> {
  serve(options);
  renderRfqDetail(RfqDetail, 'en', SCREEN_BUNDLE, { permissions });
  await userEvent.click(await screen.findByRole('tab', { name: /rfq\.detail\.tabs\.modify/ }));
  await screen.findByRole('row', { name: 'Brass lamp' });
}

const row = (name: string): HTMLElement => screen.getByRole('row', { name });
const separatorRow = (title: string): HTMLElement => row(en('quoteLines.separator.ariaRow', { title }));
const section = (name: string): HTMLElement => screen.getByRole('rowgroup', { name });
/** The line's name, as its row is named. */
const nameOf = (line: HTMLElement): string => line.getAttribute('aria-label') ?? '';
/** Spec 208 (contracts/admin-ui.md §2a) — the description sits in the row directly below its line's. */
const description = (line: HTMLElement): HTMLTextAreaElement => {
  const detail = line.nextElementSibling as HTMLElement;
  expect(detail).toHaveAttribute('data-line-detail');
  return within(detail).getByRole('textbox', { name: en('quoteLines.line.descriptionOf', { name: nameOf(line) }) }) as HTMLTextAreaElement;
};
const quantity = (line: HTMLElement): HTMLInputElement =>
  // Named as on the create screen: the column, then the line (this harness shows core keys).
  within(line).getByRole('spinbutton', { name: `rfq.detail.modify.quantity ${nameOf(line)}` }) as HTMLInputElement;
const agreed = (line: HTMLElement): HTMLInputElement =>
  within(line).getByRole('textbox', { name: `rfq.detail.modify.agreedUnitPrice ${nameOf(line)}` }) as HTMLInputElement;
const footerButton = (sectionName: string, name: string): HTMLElement => within(section(sectionName)).getByRole('button', { name });
/** The bottom bar's buttons: the ungrouped section's adds. */
const bottomButton = (name: string): HTMLElement => {
  const all = screen.getAllByRole('button', { name });
  return all[all.length - 1]!;
};

interface SavedBody {
  items: Array<Record<string, unknown>>;
  separators?: Array<Record<string, unknown>>;
  groups?: Array<Record<string, unknown>>;
}

async function save(): Promise<SavedBody> {
  await userEvent.click(screen.getByRole('button', { name: 'rfq.detail.modify.saveRevision' }));
  await waitFor(() => expect(patchSpy).toHaveBeenCalled());
  return patchSpy.mock.calls.at(-1)![1] as SavedBody;
}
const names = (body: SavedBody): string[] => body.items.map((item) => String(item['productId']));
const suggestionCalls = (): string[][] =>
  postSpy.mock.calls.filter((call) => call[0] === SUGGESTIONS_URL).map((call) => (call[1] as { productIds: string[] }).productIds);

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
  patchSpy.mockReset();
  patchSpy.mockResolvedValue({ data: {} });
  stubs.pick = null;
  stubs.browser = [];
  stubs.picks = [];
});

describe('Modify — the line description (US1, FR-001 – FR-003)', () => {
  it('writes, changes and clears descriptions; the PATCH carries each, a cleared one as null', async () => {
    await openModify();
    const lamp = row('Brass lamp');
    expect(description(lamp)).toHaveValue('Brass finish');
    await userEvent.clear(description(lamp));
    await userEvent.type(description(row('Flat cable')), '  Bring cable ties  ');
    await userEvent.type(description(row('Spare bulb')), 'Warm white');
    await userEvent.clear(description(row('Spare bulb')));
    await userEvent.type(description(row('Spare bulb')), 'Cool white');
    const body = await save();
    const byId = new Map(body.items.map((item) => [item['id'], item]));
    // Absent would keep the stored text: clearing must send null.
    expect(byId.get(LINE.lamp)).toHaveProperty('lineDescription', null);
    expect(byId.get(LINE.cable)).toHaveProperty('lineDescription', 'Bring cable ties');
    expect(byId.get(LINE.bulb)).toHaveProperty('lineDescription', 'Cool white');
  });

  it('makes a description or a separator edit an unsaved change; undoing it makes the draft clean', async () => {
    await openModify();
    const dot = (): HTMLElement | null => screen.queryByTestId('tab-unsaved-dot');
    expect(dot()).toBeNull();
    await userEvent.type(description(row('Flat cable')), 'x');
    expect(dot()).not.toBeNull();
    await userEvent.clear(description(row('Flat cable')));
    expect(dot()).toBeNull();
    await userEvent.click(footerButton('Hall', en('quoteLines.separator.add')));
    expect(dot()).not.toBeNull();
    await userEvent.click(within(section('Hall')).getAllByRole('button', { name: en('quoteLines.separator.remove', { title: en('quoteLines.separator.titleLabel') }) })[0]!);
    expect(dot()).toBeNull();
  });

  it('saves a separators-only change against the version read (If-Match), and reopens on the stored quote', async () => {
    await openModify();
    const cabling = within(separatorRow('Cabling')).getByRole('textbox', { name: en('quoteLines.separator.titleLabel') });
    await userEvent.clear(cabling);
    await userEvent.type(cabling, 'Wiring');
    await save();
    expect(patchSpy.mock.calls[0]![2]).toEqual({ headers: { 'If-Match': '"3"' } });
    // The read after the save still says *Cabling*: the draft is not kept over it.
    await waitFor(() => expect(within(separatorRow('Cabling')).getByRole('textbox')).toHaveValue('Cabling'));
    expect(screen.queryByTestId('tab-unsaved-dot')).toBeNull();
  });

  it('shows a 400 at items[i].lineDescription on the i-th SENT line, not the i-th row shown', async () => {
    await openModify();
    // A blank line in Hall is shown but not sent, and separators are rows too: sent index 2 is
    // Spare bulb, the fifth row of the editor.
    await userEvent.click(footerButton('Hall', en('quoteLines.addEmptyLine')));
    // The new line's first field, its product, takes the focus.
    expect(document.activeElement?.id).toMatch(/^rfq-modify-line-\d+-product$/);
    patchSpy.mockRejectedValueOnce(
      new ApiError(400, {
        error: { code: 'VALIDATION_FAILED', message: 'Invalid body.', details: [{ path: 'items.2.lineDescription', issue: 'too long' }] },
      }),
    );
    await save();
    const bulb = description(row('Spare bulb'));
    await waitFor(() => expect(bulb).toHaveAttribute('aria-invalid', 'true'));
    // The refused field takes the focus (it may be off screen), never the page body.
    await waitFor(() => expect(bulb).toHaveFocus());
    expect(description(row('Brass lamp'))).not.toHaveAttribute('aria-invalid');
    expect(description(row('Flat cable'))).not.toHaveAttribute('aria-invalid');
  });

  it('offers no field for the customer’s note: shown as text, sent back as stored', async () => {
    await openModify();
    const lamp = row('Brass lamp');
    expect(within(lamp).getByText(/Deliver in May/)).toBeInTheDocument();
    for (const field of within(lamp).queryAllByRole('textbox')) expect(field).not.toHaveValue('Deliver in May');
    const body = await save();
    expect(body.items.find((item) => item['id'] === LINE.lamp)).toHaveProperty('lineNote', 'Deliver in May');
  });
});

describe('Modify — separators (US5, FR-020 – FR-022)', () => {
  it('opens with the stored separators in place and saves them unchanged when nothing touched them', async () => {
    await openModify();
    expect(separatorRow('Cabling')).toBeInTheDocument();
    const body = await save();
    // Absent would keep them too, but an empty or re-indexed list would delete or move them.
    expect(body.separators).toEqual([
      { id: SEP.cabling, title: 'Cabling', groupKey: G_HALL, lineIndex: 1 },
      { id: SEP.phase, title: 'Phase two', groupKey: G_EMPTY, lineIndex: 0 },
      { id: SEP.spares, title: 'Spares', groupKey: null, lineIndex: 0 },
    ]);
  });

  it('counts lineIndex over the SENT lines: a blank line before a separator does not shift it', async () => {
    await openModify();
    await userEvent.click(footerButton('Hall', en('quoteLines.addEmptyLine')));
    await userEvent.click(footerButton('Hall', en('quoteLines.separator.add')));
    await userEvent.type(within(section('Hall')).getAllByRole('textbox', { name: en('quoteLines.separator.titleLabel') }).at(-1)!, 'Extras');
    const body = await save();
    expect(body.items).toHaveLength(3);
    expect(body.separators).toContainEqual({ title: 'Extras', groupKey: G_HALL, lineIndex: 2 });
  });

  it('inserts in a group and ungrouped, renames, moves to a group, removes; the PATCH says the same', async () => {
    await openModify();
    await userEvent.click(footerButton('Hall', en('quoteLines.separator.add')));
    await userEvent.type(within(section('Hall')).getAllByRole('textbox', { name: en('quoteLines.separator.titleLabel') }).at(-1)!, 'Hall extras');
    await userEvent.click(bottomButton(en('quoteLines.separator.add')));
    await userEvent.type(screen.getAllByRole('textbox', { name: en('quoteLines.separator.titleLabel') }).at(-1)!, 'Tail');
    // Rename.
    const cabling = within(separatorRow('Cabling')).getByRole('textbox', { name: en('quoteLines.separator.titleLabel') });
    await userEvent.clear(cabling);
    await userEvent.type(cabling, 'Wiring');
    // Move *Spares* into Hall (the end of it).
    await userEvent.click(
      within(separatorRow('Spares')).getByRole('button', {
        name: en('quoteLines.separator.moveMenu', { title: 'Spares' }),
      }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Hall' }));
    // Remove *Phase two*.
    await userEvent.click(within(separatorRow('Phase two')).getByRole('button', { name: en('quoteLines.separator.remove', { title: 'Phase two' }) }));
    expect(screen.queryByRole('row', { name: en('quoteLines.separator.ariaRow', { title: 'Phase two' }) })).toBeNull();
    // Nothing else in its group: focus goes to the group's *Add products*.
    expect(footerButton('Later phase', en('quoteLines.picker.addProducts'))).toHaveFocus();
    const body = await save();
    expect(body.separators).toEqual([
      { id: SEP.cabling, title: 'Wiring', groupKey: G_HALL, lineIndex: 1 },
      { title: 'Hall extras', groupKey: G_HALL, lineIndex: 2 },
      { id: SEP.spares, title: 'Spares', groupKey: G_HALL, lineIndex: 2 },
      { title: 'Tail', groupKey: null, lineIndex: 1 },
    ]);
  });

  // Defect (sixth review round): "Move line Separator: Cabling" and "Move Separator: Cabling".
  it('names a separator’s handle and menu naturally and apart, and announces its moves by its title', async () => {
    await openModify();
    const cabling = separatorRow('Cabling');
    const handle = within(cabling).getByRole('button', { name: 'Reorder separator “Cabling”' });
    expect(within(cabling).getByRole('button', { name: 'Move separator “Cabling”' })).not.toBe(handle);
    fireEvent.keyDown(handle, { key: ' ' });
    await waitFor(() => expect(document.body).toHaveTextContent(/Separator “Cabling” lifted in /));
    fireEvent.keyDown(handle, { key: 'Escape' });
  });

  it('moves a separator with the keyboard on its handle, like a line', async () => {
    await openModify();
    const handle = within(separatorRow('Cabling')).getByRole('button', {
      name: en('quoteLines.separator.handle', { title: 'Cabling' }),
    });
    fireEvent.keyDown(handle, { key: 'ArrowUp', altKey: true });
    const body = await save();
    expect(body.separators?.[0]).toEqual({ id: SEP.cabling, title: 'Cabling', groupKey: G_HALL, lineIndex: 0 });
  });

  it('offers Split line on a product line and never on a separator', async () => {
    await openModify();
    const split = (name: string): RegExp => new RegExp(en('lineGroups.split.action', { name }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    expect(within(row('Brass lamp')).getByRole('button', { name: split('Brass lamp') })).toBeInTheDocument();
    const cabling = separatorRow('Cabling');
    expect(within(cabling).queryByRole('button', { name: /split/i })).toBeNull();
    expect(within(cabling).queryByRole('spinbutton')).toBeNull();
  });

  it('refuses the save while a separator has no title, and says so on that row', async () => {
    await openModify();
    await userEvent.click(footerButton('Hall', en('quoteLines.separator.add')));
    await userEvent.click(screen.getByRole('button', { name: 'rfq.detail.modify.saveRevision' }));
    const field = within(section('Hall')).getAllByRole('textbox', { name: en('quoteLines.separator.titleLabel') }).at(-1)!;
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    await waitFor(() => expect(field).toHaveFocus());
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('shows a 400 at separators[i] on the i-th sent separator', async () => {
    await openModify();
    patchSpy.mockRejectedValueOnce(
      new ApiError(400, {
        error: { code: 'VALIDATION_FAILED', message: 'Invalid body.', details: [{ path: 'separators.2.lineIndex', issue: 'Past the section' }] },
      }),
    );
    await save();
    const spares = within(separatorRow('Spares')).getByRole('textbox', { name: en('quoteLines.separator.titleLabel') });
    await waitFor(() => expect(spares).toHaveAttribute('aria-invalid', 'true'));
    expect(within(separatorRow('Cabling')).getByRole('textbox')).not.toHaveAttribute('aria-invalid');
    // Translated, as on the create screen; never the server's own wording.
    expect(within(separatorRow('Spares')).getByText(en('quoteLines.separator.refused'))).toBeInTheDocument();
    expect(within(separatorRow('Spares')).queryByText('Past the section')).toBeNull();
    await waitFor(() => expect(spares).toHaveFocus());
  });

  it('says on an empty group’s separator that the customer does not see it, and only there', async () => {
    await openModify();
    expect(within(separatorRow('Phase two')).getByText(en('quoteLines.separator.hiddenEmptyGroup'))).toBeInTheDocument();
    expect(within(separatorRow('Cabling')).queryByText(en('quoteLines.separator.hiddenEmptyGroup'))).toBeNull();
  });
});

describe('Modify — Add products (US3, FR-011 – FR-016)', () => {
  const PICKS = [
    { id: P.shade, sku: 'SHD-1', slug: 'shade', name: 'Linen shade', status: 'active', type: 'simple', quantity: 3 },
    { id: P.clip, sku: 'CLP-1', slug: 'clip', name: 'Cable clip', status: 'active', type: 'simple', quantity: 25, noFixedPrice: true },
    { id: P.lamp, sku: 'LMP-01', slug: 'lamp', name: 'Brass lamp', status: 'active', type: 'simple', quantity: 1 },
  ];

  it('opens the dialog for its section with quantities, filters, already-added marks and the marker', async () => {
    await openModify();
    await userEvent.click(footerButton('Hall', en('quoteLines.picker.addProducts')));
    const props = stubs.browser.at(-1)!;
    expect(props).toMatchObject({ quantities: true, attributeFilters: true, alreadyAddedSelectable: true, showNoFixedPriceMarker: true });
    expect([...(props['alreadyAddedIds'] as string[])].sort()).toEqual([P.lamp, P.cable, P.bulb].sort());
  });

  it('adds the confirmed picks to that group, in pick order, with their quantities and markers', async () => {
    await openModify();
    stubs.picks = PICKS;
    await userEvent.click(footerButton('Hall', en('quoteLines.picker.addProducts')));
    await userEvent.click(screen.getByRole('button', { name: 'confirm picks' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(quantity(row('Linen shade'))).toHaveValue(3);
    expect(quantity(row('Cable clip'))).toHaveValue(25);
    expect(within(row('Cable clip')).getByText(MARKER)).toBeInTheDocument();
    expect(within(row('Linen shade')).queryByText(MARKER)).toBeNull();
    const body = await save();
    expect(names(body)).toEqual([P.lamp, P.cable, P.shade, P.clip, P.lamp, P.bulb]);
    const added = body.items.slice(2, 5);
    expect(added.map((item) => [item['quantity'], item['groupKey'], item['id']])).toEqual([
      [3, G_HALL, undefined],
      [25, G_HALL, undefined],
      [1, G_HALL, undefined],
    ]);
  });

  // Defect (second review round): without `catalog:read` *Modify*'s *Add products* stayed live and
  // opened a browser that cannot list; the create screen disables it and says why.
  it('without catalog:read disables every Add products with the shared permission reason', async () => {
    await openModify({}, ['rfqs:handle']);
    const adds = [footerButton('Hall', en('quoteLines.picker.addProducts')), bottomButton(en('quoteLines.picker.addProducts'))];
    for (const add of adds) {
      expect(add).toBeDisabled();
      expect(document.getElementById(add.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
        'productBrowser.trigger.noPermission',
      );
    }
  });

  // Defect (third review round): the editor's onChange wrote the rows it was rendered with, so a
  // price answer applied in the same tick as a move was lost (the create screen was fixed before).
  it('keeps a price answer that lands in the same tick as a move', async () => {
    await openModify();
    heldPrices = [];
    stubs.picks = PICKS.slice(0, 1);
    await userEvent.click(bottomButton(en('quoteLines.picker.addProducts')));
    await userEvent.click(screen.getByRole('button', { name: 'confirm picks' }));
    await waitFor(() => expect(heldPrices).toHaveLength(1));
    const handle = within(row('Linen shade')).getByRole('button', { name: en('lineGroups.announce.handle', { name: 'Linen shade' }) });
    // The answer is applied and, before React renders it, the line is moved up.
    await act(async () => {
      heldPrices![0]!();
      for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
      fireEvent.keyDown(handle, { key: 'ArrowUp', altKey: true });
    });
    const ungrouped = within(section(en('lineGroups.ungrouped'))).getAllByRole('row').map(nameOf).filter((name) => name !== '');
    expect(ungrouped.indexOf('Linen shade')).toBeLessThan(ungrouped.indexOf('Spare bulb'));
    expect(agreed(row('Linen shade'))).toHaveValue('10.00');
  });

  it('adds ungrouped picks from the bottom bar to the end of the ungrouped lines', async () => {
    await openModify();
    stubs.picks = PICKS.slice(0, 1);
    await userEvent.click(bottomButton(en('quoteLines.picker.addProducts')));
    await userEvent.click(screen.getByRole('button', { name: 'confirm picks' }));
    const body = await save();
    expect(body.items.at(-1)).toMatchObject({ productId: P.shade, quantity: 3, groupKey: null });
  });

  it('does not refuse a pick below its minimum; the saved revision flags it as it flags an added line', async () => {
    let saved = false;
    const flagged = (): Record<string, unknown> => {
      const base = quote();
      const items = [...(base['items'] as Array<Record<string, unknown>>)];
      items.push({
        ...items[2],
        id: uuid(104),
        productId: P.shade,
        productName: 'Linen shade',
        quantity: 1,
        groupId: null,
        position: 1,
        minimumWarning: { kind: 'pieces', minimum: 10 },
      });
      return { ...base, items, version: 4 };
    };
    await openModify({ quote: () => (saved ? flagged() : quote()) });
    stubs.picks = [{ ...PICKS[0]!, quantity: 1 }];
    await userEvent.click(bottomButton(en('quoteLines.picker.addProducts')));
    await userEvent.click(screen.getByRole('button', { name: 'confirm picks' }));
    patchSpy.mockImplementation(() => {
      saved = true;
      return Promise.resolve({ data: {} });
    });
    const body = await save();
    expect(body.items.at(-1)).toMatchObject({ productId: P.shade, quantity: 1 });
    await waitFor(() => expect(within(row('Linen shade')).getByText('rfq.detail.minimum.pieces')).toBeInTheDocument());
  });
});

describe('Modify — accessory suggestions (US4, FR-017 – FR-019)', () => {
  const SHADE = { id: P.shade, sku: 'SHD-1', slug: 'shade', name: 'Linen shade', status: 'active', type: 'simple', quantity: 1 };
  const DIMMER = { id: P.dimmer, sku: 'DIM-1', slug: 'dimmer', name: 'Wall dimmer', status: 'active', type: 'simple', quantity: 2 };
  const ACCESSORIES = {
    [P.shade]: [
      { id: P.clip, sku: 'CLP-1', name: 'Cable clip' },
      { id: P.bulb, sku: 'BLB-9', name: 'Spare bulb' },
    ],
    [P.dimmer]: [{ id: P.clip, sku: 'CLP-1', name: 'Cable clip' }],
  };
  const panel = (): HTMLElement => screen.getByRole('region', { name: en('quoteLines.accessories.title') });
  const addAccessory = async (name: string, qty?: string): Promise<void> => {
    const item = within(panel()).getByText(name).closest('li')!;
    if (qty !== undefined) {
      const field = within(item).getByRole('spinbutton');
      await userEvent.clear(field);
      await userEvent.type(field, qty);
    }
    await userEvent.click(within(item).getByRole('button', { name: en('quoteLines.accessories.addNamed', { name }) }));
  };

  async function pickInHall(picks = [SHADE, DIMMER]): Promise<void> {
    stubs.picks = picks;
    await userEvent.click(footerButton('Hall', en('quoteLines.picker.addProducts')));
    await userEvent.click(screen.getByRole('button', { name: 'confirm picks' }));
    await within(panel()).findByText('Cable clip');
  }

  it('lists each accessory of the confirmed picks once, with its suggesters, and marks those already on the quote', async () => {
    await openModify({ accessories: ACCESSORIES });
    await pickInHall();
    expect(suggestionCalls()).toEqual([[P.shade, P.dimmer]]);
    expect(within(panel()).getAllByText('Cable clip')).toHaveLength(1);
    const clip = within(panel()).getByText('Cable clip').closest('li')!;
    expect(clip).toHaveTextContent(en('quoteLines.accessories.suggestedBy', { names: 'Linen shade, Wall dimmer' }));
    expect(within(clip).queryByText(en('quoteLines.accessories.alreadyOnQuote'))).toBeNull();
    const bulb = within(panel()).getByText('Spare bulb').closest('li')!;
    expect(within(bulb).getByText(en('quoteLines.accessories.alreadyOnQuote'))).toBeInTheDocument();
  });

  it('adds a chosen accessory with its quantity right after the first suggester’s line, in its group', async () => {
    await openModify({ accessories: ACCESSORIES });
    await pickInHall();
    await addAccessory('Cable clip', '6');
    const body = await save();
    expect(names(body)).toEqual([P.lamp, P.cable, P.shade, P.clip, P.dimmer, P.bulb]);
    expect(body.items[3]).toMatchObject({ productId: P.clip, quantity: 6, groupKey: G_HALL });
  });

  it('follows the suggester where it was moved meanwhile', async () => {
    await openModify({ accessories: ACCESSORIES });
    await pickInHall();
    await userEvent.click(within(row('Linen shade')).getByRole('button', { name: en('lineGroups.moveLine', { name: 'Linen shade' }) }));
    await userEvent.click(await screen.findByRole('menuitem', { name: en('lineGroups.ungrouped') }));
    await addAccessory('Cable clip');
    const body = await save();
    expect(names(body)).toEqual([P.lamp, P.cable, P.dimmer, P.bulb, P.shade, P.clip]);
    expect(body.items.at(-1)).toMatchObject({ productId: P.clip, quantity: 1, groupKey: null });
  });

  it('adds to the end of the section when the suggester’s line is gone', async () => {
    await openModify({ accessories: ACCESSORIES });
    await pickInHall([SHADE]);
    await userEvent.click(within(row('Linen shade')).getByRole('button', { name: en('quoteLines.line.remove', { name: 'Linen shade' }) }));
    // The removed line's neighbour in its section (here the previous one) takes the focus.
    expect(document.activeElement?.id).toBe(`rfq-modify-${LINE.cable}-product`);
    await addAccessory('Cable clip');
    const body = await save();
    expect(names(body)).toEqual([P.lamp, P.cable, P.clip, P.bulb]);
    expect(body.items[2]).toMatchObject({ groupKey: G_HALL });
  });

  it('adds nothing on dismiss', async () => {
    await openModify({ accessories: ACCESSORIES });
    await pickInHall();
    await userEvent.click(within(panel()).getByRole('button', { name: en('quoteLines.accessories.dismiss') }));
    expect(screen.queryByRole('region', { name: en('quoteLines.accessories.title') })).toBeNull();
    // Focus lands on the section's named *Add products*, not on an unnamed element.
    expect(footerButton('Hall', en('quoteLines.picker.addProducts'))).toHaveFocus();
    const body = await save();
    expect(names(body)).toEqual([P.lamp, P.cable, P.shade, P.dimmer, P.bulb]);
  });

  it('asks for no further suggestions after adding an accessory (one level deep)', async () => {
    await openModify({ accessories: ACCESSORIES });
    await pickInHall();
    await addAccessory('Cable clip');
    await waitFor(() => expect(row('Cable clip')).toBeInTheDocument());
    expect(suggestionCalls()).toHaveLength(1);
  });

  it('suggests for a product chosen through Add line, and not for a stored line switched to another product', async () => {
    await openModify({ accessories: ACCESSORIES });
    stubs.pick = { ...DIMMER };
    await userEvent.click(within(row('Spare bulb')).getByRole('button', { name: /^pick / }));
    expect(suggestionCalls()).toEqual([]);
    await userEvent.click(bottomButton(en('quoteLines.addEmptyLine')));
    await userEvent.click(screen.getByRole('button', { name: 'pick null' }));
    await waitFor(() => expect(suggestionCalls()).toEqual([[P.dimmer]]));
  });
});

describe('Modify — line catalogue and per-kind summary (US2, US6)', () => {
  const kindSummary = (): HTMLElement => screen.getAllByRole('table').find((table) => table.hasAttribute('data-kind-summary'))!;
  const kindRow = (label: string): string[] =>
    Array.from(within(kindSummary()).getByText(label).closest('tr')!.querySelectorAll('td')).map((cell) => cell.textContent ?? '');

  it('reads saved lines by the quote, and new ones through POST line-catalog with the quote’s channel', async () => {
    await openModify();
    expect(getSpy).toHaveBeenCalledWith(LINE_CATALOG_GET);
    stubs.picks = [{ id: P.shade, sku: 'SHD-1', slug: 'shade', name: 'Linen shade', status: 'active', type: 'simple', quantity: 1 }];
    await userEvent.click(bottomButton(en('quoteLines.picker.addProducts')));
    await userEvent.click(screen.getByRole('button', { name: 'confirm picks' }));
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(LINE_CATALOG_POST, { salesChannelId: CHANNEL_ID, lines: [{ productId: P.shade, variantId: null }] }),
    );
  });

  it('follows unsaved quantity and price edits, and counts an unanswered line as not classified yet', async () => {
    await openModify();
    await within(kindSummary()).findByText('Lamps');
    expect(kindRow('Lamps')[0]).toBe('2');
    await userEvent.clear(quantity(row('Brass lamp')));
    await userEvent.type(quantity(row('Brass lamp')), '5');
    await userEvent.clear(agreed(row('Brass lamp')));
    await userEvent.type(agreed(row('Brass lamp')), '12');
    expect(kindRow('Lamps')[0]).toBe('5');
    expect(kindRow('Lamps')[1]).toMatch(/60[.,]00/);
    // A picked product whose entry has not answered is not "Unclassified".
    stubs.picks = [{ id: P.shade, sku: 'SHD-1', slug: 'shade', name: 'Linen shade', status: 'active', type: 'simple', quantity: 7 }];
    await userEvent.click(bottomButton(en('quoteLines.picker.addProducts')));
    await userEvent.click(screen.getByRole('button', { name: 'confirm picks' }));
    expect(kindRow(en('quoteLines.kindSummary.notClassifiedYet'))[0]).toBe('7');
    expect(kindRow(en('quoteLines.kindSummary.unclassified'))[0]).toBe('1');
  });

  it('names the saved line’s product code from the catalogue', async () => {
    await openModify();
    await waitFor(() => expect(within(row('Brass lamp')).getByText('LMP-01')).toBeInTheDocument());
  });
});

describe('Modify — a quote without groups (FR-020, FR-022)', () => {
  /** The same three lines, no group and no separator. */
  const ungrouped = (): Record<string, unknown> => {
    const base = quote();
    return {
      ...base,
      itemGroups: [],
      items: (base['items'] as Array<Record<string, unknown>>).map((item, position) => ({ ...item, groupId: null, position })),
      separators: [],
    };
  };

  // Defect: without a group the rows had no handle, so a new separator stayed last and headed nothing.
  it('moves a new separator above the first line by keyboard and saves it there; an untouched quote is clean', async () => {
    await openModify({ quote: ungrouped });
    expect(screen.queryByTestId('tab-unsaved-dot')).toBeNull();
    expect(screen.queryByRole('button', { name: /Move .* to group/ })).toBeNull();
    await userEvent.click(bottomButton(en('quoteLines.separator.add')));
    // The new separator's title takes the focus.
    const title = screen.getByRole('textbox', { name: en('quoteLines.separator.titleLabel') });
    expect(title).toHaveFocus();
    await userEvent.type(title, 'Lighting');
    const handle = screen.getByRole('button', {
      name: en('quoteLines.separator.handle', { title: 'Lighting' }),
    });
    handle.focus();
    await userEvent.keyboard(' {ArrowUp}{ArrowUp}{ArrowUp} ');
    const body = await save();
    expect(names(body)).toEqual([P.lamp, P.cable, P.bulb]);
    expect(body.separators).toEqual([{ title: 'Lighting', groupKey: null, lineIndex: 0 }]);
  });

  it('moves a line by keyboard too, and the save sends the new order', async () => {
    await openModify({ quote: ungrouped });
    const handle = screen.getByRole('button', { name: en('lineGroups.announce.handle', { name: 'Spare bulb' }) });
    handle.focus();
    await userEvent.keyboard('{Alt>}{ArrowUp}{ArrowUp}{/Alt}');
    expect(screen.getByTestId('tab-unsaved-dot')).toBeInTheDocument();
    const body = await save();
    expect(names(body)).toEqual([P.bulb, P.lamp, P.cable]);
  });

  // Defect (second review round): dragging was the only pointer way to reorder (WCAG 2.5.7).
  it('moves a line with Move up / Move down in its menu, the menu in the product cell', async () => {
    await openModify({ quote: ungrouped });
    const trigger = within(row('Spare bulb')).getByRole('button', { name: en('lineGroups.moveLine', { name: 'Spare bulb' }) });
    expect(trigger.closest('th[scope="row"]')).not.toBeNull();
    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('menuitem', { name: en('lineGroups.moveLineUp') }));
    const body = await save();
    expect(names(body)).toEqual([P.lamp, P.bulb, P.cable]);
  });
});

describe('Modify — table layout (U1, U2)', () => {
  it('with 4 attribute columns: identity sticky left, line total sticky right, every spanning row spans them all', async () => {
    await openModify();
    await within(row('Brass lamp')).findByText('LMP-01');
    const table = row('Brass lamp').closest('table')!;
    const heads = within(table.querySelector('thead')!).getAllByRole('columnheader');
    expect(heads.map((head) => head.textContent)).toEqual(expect.arrayContaining(['Finish', 'Voltage', 'IP rating', 'Colour']));
    const columns = heads.length;
    const lamp = row('Brass lamp');
    expect(lamp.children).toHaveLength(columns);
    const first = lamp.children[0] as HTMLElement;
    // The line total, then the row's actions: both sticky right from `md` (§2a).
    const total = lamp.children[columns - 2] as HTMLElement;
    const actions = lamp.children[columns - 1] as HTMLElement;
    expect(first.className).toMatch(/(^|\s)sticky(\s|$)/);
    expect(total.className).toMatch(/md:sticky/);
    expect(total).toHaveTextContent(/20[.,]00/);
    expect(actions.className).toMatch(/md:sticky/);
    expect(within(actions).getByRole('button', { name: en('quoteLines.line.remove', { name: 'Brass lamp' }) })).toBeInTheDocument();
    const spanning = Array.from(table.querySelectorAll('tbody tr')).filter((tr) => tr.children.length === 1);
    // Group headings, separators, line descriptions, summaries, footers and the empty-group hint.
    expect(spanning.length).toBeGreaterThan(6);
    for (const tr of spanning) expect(tr.children[0]!.getAttribute('colspan'), tr.textContent ?? '').toBe(String(columns));
    // The scroll container is the read view's: the table's own parent, nothing kit-made in between.
    expect(table.parentElement!.className).toContain('group/lines-scroll');
  });
});

describe('RfqDetail Modify — two variants of one product (contracts/admin-ui.md §2a)', () => {
  it('names every control of a line with its variant', async () => {
    const [lamp] = quote()['items'] as Array<Record<string, unknown>>;
    const items = [
      { ...lamp, groupId: null, variantId: uuid(21), variantLabel: 'Red' },
      { ...lamp, id: LINE.cable, groupId: null, position: 1, variantId: uuid(22), variantLabel: 'Blue' },
    ];
    serve({ quote: () => quote({ items }) });
    renderRfqDetail(RfqDetail, 'en', SCREEN_BUNDLE, { permissions: ['rfqs:handle', 'catalog:read'] });
    await userEvent.click(await screen.findByRole('tab', { name: /rfq\.detail\.tabs\.modify/ }));

    for (const name of ['Brass lamp (Red)', 'Brass lamp (Blue)']) {
      const line = await screen.findByRole('row', { name });
      expect(quantity(line)).toHaveValue(2);
      expect(agreed(line)).toHaveValue('10.00');
      expect(description(line)).toHaveValue('Brass finish');
      expect(within(line).getByRole('button', { name: en('quoteLines.line.remove', { name }) })).toBeInTheDocument();
      expect(within(line).getByRole('button', { name: en('lineGroups.announce.handle', { name }) })).toBeInTheDocument();
    }
  });
});

describe('Polish move announcements', () => {
  it('never open a sentence with the row name: a separator is named in lower case', () => {
    const pl = JSON.parse(
      readFileSync(resolve(process.cwd(), '../packages/modules/quote_requests/i18n/pl.json'), 'utf8'),
    ) as Record<string, string>;
    const announcements = Object.entries(pl).filter(([key]) => key.startsWith('lineGroups.announce.'));
    expect(announcements.length).toBeGreaterThan(0);
    expect(announcements.filter(([, text]) => /(^|[.!?] )\{name\}/.test(text))).toEqual([]);
  });
});
