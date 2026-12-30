import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@endora-commerce/admin-kit/lib';
import type { Bundle } from '@endora-commerce/admin-kit/i18n';
import { renderWithI18n } from '../../helpers/render-with-i18n';
import { answerEveryLine, type ResolveBody } from './price-resolve-answer';
import { branchSearchAnswer, partyCandidatesAnswer, waitForContact } from '../../helpers/party-candidates';
import { adminSession, modulePresence, withSession } from '../../helpers/render-with-session';

/**
 * `specs/208-quote-line-editing/` T072 — the create screen wires the shared line components
 * (`QR/src/admin/lines/`): descriptions, separators, the product browser with quantities, accessory
 * suggestions, the line catalogue and the per-kind summary, and sends what they hold. The
 * components' own states are proved in their own tests; this file proves the wiring and the
 * `POST /api/v1/admin/quote-requests` body.
 *
 * The product browser is a stub that records its props and confirms the picks a test hands it:
 * the dialog is the kit's, tested there. The bundles are the shipped English ones, read off disk,
 * so a key the screen asks for and no bundle has fails here.
 */

const getSpy = vi.fn();
const postSpy = vi.fn();
const navigateSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>(
    '@endora-commerce/admin-kit/lib',
  );
  return {
    ...actual,
    apiClient: {
      get: (...a: unknown[]) => getSpy(...a),
      post: (...a: unknown[]) => postSpy(...a),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigateSpy };
});

interface Pick {
  id: string;
  sku: string;
  slug: string;
  name: string;
  status: 'active';
  type: 'simple';
  quantity: number;
  noFixedPrice?: boolean;
}

/** What the stub browser was last opened with, and what its confirm hands the page. */
let browserProps: Record<string, unknown> | null = null;
let nextPicks: Pick[] = [];
let browserOpenings = 0;

vi.mock('@endora-commerce/admin-kit/components', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/components')>(
    '@endora-commerce/admin-kit/components',
  );
  const { useEffect } = await import('react');
  return {
    ...actual,
    ProductBrowserDialog: (props: Record<string, unknown> & { open: boolean; onConfirm: (items: unknown[]) => void }) => {
      useEffect(() => {
        if (props.open) browserOpenings += 1;
      }, [props.open]);
      if (!props.open) return null;
      browserProps = props;
      return (
        <div role="dialog" aria-label="browser">
          <button type="button" onClick={() => props.onConfirm(nextPicks)}>
            confirm-picks
          </button>
        </div>
      );
    },
  };
});

const { RfqCreatePage } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqCreatePage');

const REPO_ROOT = resolve(process.cwd(), '..');
const readBundle = (path: string): Record<string, string> =>
  JSON.parse(readFileSync(join(REPO_ROOT, path), 'utf8')) as Record<string, string>;
const CORE = readBundle('packages/modules/_i18n/i18n/en.json');
const QR = readBundle('packages/modules/quote_requests/i18n/en.json');
const BUNDLE: Bundle = { core: CORE, quote_requests: QR };
const fill = (template: string, params: Record<string, string | number> = {}): string =>
  template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`));
const core = (key: string, params?: Record<string, string | number>): string => {
  const value = CORE[key];
  if (value === undefined) throw new Error(`missing core key ${key}`);
  return fill(value, params);
};
const qr = (key: string, params?: Record<string, string | number>): string => {
  const value = QR[key];
  if (value === undefined) throw new Error(`missing quote_requests key ${key}`);
  return fill(value, params);
};

// ---------------------------------------------------------------- fixtures

const ORGANIZATION_ID = '00000000-0000-4000-8000-0000000000a1';
const CHANNEL_A = '00000000-0000-4000-8000-00000000ccc1';
const CHANNEL_B = '00000000-0000-4000-8000-00000000ccc2';
const CUSTOMER = {
  id: '00000000-0000-4000-8000-0000000c0001',
  email: 'jan@acme.test',
  firstName: 'Jan',
  lastName: 'Kowalski',
  organizationId: ORGANIZATION_ID,
  organizationName: 'Acme',
};

const pad = (n: number): string => String(n).padStart(2, '0');
const productId = (n: number): string => `00000000-0000-4000-8000-0000000d00${pad(n)}`;
function product(n: number, quantity = 1, extra: Partial<Pick> = {}): Pick {
  return { id: productId(n), sku: `SKU-${pad(n)}`, slug: `p${pad(n)}`, name: `Widget ${pad(n)}`, status: 'active', type: 'simple', quantity, ...extra };
}
const CABLE = { id: '00000000-0000-4000-8000-0000000e0001', sku: 'ACC-1', name: 'Cable', slug: 'cable' };

const CREATE = '/api/v1/admin/quote-requests';
const RESOLVE = '/api/v1/admin/price-books/resolve';
const CATALOG = '/api/v1/admin/quote-requests/line-catalog';
const SUGGEST = '/api/v1/admin/quote-requests/accessory-suggestions';

/** Organisations' channels: one by default; two when a test needs to change it. */
let channelIds: string[] = [CHANNEL_A];
/** The kind each product's catalogue entry answers; absent = `null` (Unclassified). */
let kindOf: Record<string, string> = {};
/** Held catalogue answers, released by the test. */
let holdCatalog = false;
let heldCatalog: Array<() => void> = [];
/** Which batch products suggest the cable. */
let cableSuggestedBy: string[] = [];
let createAnswer: (() => Promise<unknown>) | null = null;
/** While set, price answers are held here, released by the test. */
let heldPrices: Array<() => void> | null = null;

const posts = (path: string): Array<Record<string, unknown>> =>
  postSpy.mock.calls.filter(([p]) => p === path).map(([, body]) => body as Record<string, unknown>);
const createBody = (): {
  items: Array<Record<string, unknown>>;
  separators?: Array<Record<string, unknown>>;
  groups?: Array<{ key: string; name: string }>;
} => {
  const bodies = posts(CREATE);
  expect(bodies).toHaveLength(1);
  return bodies[0] as never;
};

function catalogEntries(lines: Array<{ productId: string }>): Record<string, unknown> {
  return Object.fromEntries(
    lines.map((line) => [
      `${line.productId}:-`,
      { exists: true, sku: `CAT-${line.productId.slice(-2)}`, thumbnailUrl: null, values: { colour: `Colour ${line.productId.slice(-2)}` }, kindValue: kindOf[line.productId] ?? null },
    ]),
  );
}

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
  navigateSpy.mockReset();
  browserProps = null;
  nextPicks = [];
  browserOpenings = 0;
  channelIds = [CHANNEL_A];
  kindOf = {};
  holdCatalog = false;
  heldCatalog = [];
  cableSuggestedBy = [];
  createAnswer = null;
  heldPrices = null;
  getSpy.mockImplementation((path: string) => {
    if (path === `/api/v1/admin/organizations/${ORGANIZATION_ID}/sales-channels`) {
      return Promise.resolve({
        data: {
          organizationId: ORGANIZATION_ID,
          assignedSalesChannelIds: channelIds,
          options: channelIds.map((id, index) => ({
            id,
            code: `ch${index}`,
            name: { 'en-US': `Channel ${index}` },
            active: true,
            systemDefault: index === 0,
            defaultCurrency: 'PLN',
          })),
        },
      });
    }
    const parties = partyCandidatesAnswer(path, [CUSTOMER]) ?? branchSearchAnswer(path, [CUSTOMER]);
    if (parties) return parties;
    if (path === `/api/v1/admin/customers/${CUSTOMER.id}`) return Promise.resolve({ data: CUSTOMER });
    if (path.startsWith('/api/v1/admin/catalog/products')) {
      const q = (new URLSearchParams(path.split('?')[1] ?? '').get('q') ?? '').toLowerCase();
      const rows = [1, 2, 3].map((n) => product(n)).filter((p) => p.name.toLowerCase().includes(q));
      return Promise.resolve({ data: rows, pagination: { page: 0, pageSize: 20, total: rows.length } });
    }
    return Promise.resolve({ data: [] });
  });
  postSpy.mockImplementation((path: string, body: Record<string, unknown>) => {
    if (path === RESOLVE) {
      // Widget 09 has no price for this buyer (its no-fixed-price mark stays on). Issue #3742 — the
      // lines asked together are answered together, each under its own key.
      const answer = answerEveryLine(body as unknown as ResolveBody, (line) => (line.productId === productId(9) ? null : '10.00'));
      if (heldPrices) {
        const held = heldPrices;
        return new Promise((done) => held.push(() => done(answer)));
      }
      return Promise.resolve(answer);
    }
    if (path === CATALOG) {
      const answer = {
        data: {
          columns: [{ key: 'colour', label: 'Colour' }],
          kind: { key: 'kind', label: 'Kind', options: [{ value: 'tool', label: 'Tool' }, { value: 'part', label: 'Part' }] },
          entries: catalogEntries(body.lines as Array<{ productId: string }>),
        },
      };
      if (!holdCatalog) return Promise.resolve(answer);
      return new Promise((release) => heldCatalog.push(() => release(answer)));
    }
    if (path === SUGGEST) {
      const asked = body.productIds as string[];
      const by = cableSuggestedBy.filter((id) => asked.includes(id));
      return Promise.resolve({ data: { suggestions: by.length > 0 ? [{ product: CABLE, suggestedBy: by }] : [] } });
    }
    if (path === CREATE) return createAnswer ? createAnswer() : Promise.resolve({ data: { id: 'new-rfq-1', version: 1 } });
    return Promise.resolve({ data: [] });
  });
});

function renderPage(permissions: string[] = ['*']): void {
  renderWithI18n(
    <StrictMode>
      {withSession(
        <MemoryRouter initialEntries={[`/quote-requests/new?customerAccountId=${CUSTOMER.id}`]}>
          <RfqCreatePage />
        </MemoryRouter>,
        { session: adminSession({ permissions }), presence: modulePresence({ present: ['quote_requests'] }) },
      )}
    </StrictMode>,
    BUNDLE,
  );
}

type User = ReturnType<typeof userEvent.setup>;

/** Opens the browser through `trigger` and confirms `picks`. */
async function pick(user: User, trigger: HTMLElement, picks: Pick[]): Promise<void> {
  nextPicks = picks;
  await user.click(trigger);
  await user.click(await screen.findByRole('button', { name: 'confirm-picks' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'browser' })).toBeNull());
}
// The ungrouped section's *Add products* (the screen's one browser button outside a group).
const browseButton = (): HTMLElement => screen.getAllByRole('button', { name: qr('quoteLines.picker.addProducts') }).at(-1)!;
const rowgroup = (name: string): HTMLElement => screen.getByRole('rowgroup', { name });
const submitButton = (): HTMLElement => screen.getByRole('button', { name: core('rfqCreate.submit') });
const lineRow = (name: string): HTMLElement => {
  const row = screen.getByText(name, { selector: '[data-line-name]' }).closest('tr');
  if (!row) throw new Error(`no line row for ${name}`);
  return row as HTMLElement;
};
const qtyInput = (name: string): HTMLInputElement =>
  screen.getByRole('textbox', { name: `${core('rfqCreate.field.quantity')} ${name}` }) as HTMLInputElement;
const priceInput = (name: string): HTMLInputElement =>
  screen.getByRole('textbox', { name: `${core('rfqCreate.field.agreedUnitPrice')} ${name}` }) as HTMLInputElement;
/** A line's second row (spec 208, contracts/admin-ui.md §2a): its description, directly below it. */
const detailRow = (name: string): HTMLElement => {
  const next = lineRow(name).nextElementSibling;
  if (!(next instanceof HTMLElement) || !next.hasAttribute('data-line-detail')) throw new Error(`no detail row for ${name}`);
  return next;
};
const descriptionOf = (name: string): HTMLTextAreaElement =>
  within(detailRow(name)).getByRole('textbox', { name: qr('quoteLines.line.descriptionOf', { name }) }) as HTMLTextAreaElement;
const separatorTitles = (): HTMLInputElement[] =>
  screen.queryAllByRole('textbox', { name: qr('quoteLines.separator.titleLabel') }) as HTMLInputElement[];
/** The rows of the table in display order: a line by its name, a separator as `§title`. */
function displayed(): string[] {
  return Array.from(document.querySelectorAll('tbody tr')).flatMap((tr) => {
    const name = tr.querySelector('[data-line-name]')?.textContent;
    if (name) return [name];
    if (tr.hasAttribute('data-spanning')) {
      return [`§${(tr.querySelector(`input[aria-label="${qr('quoteLines.separator.titleLabel')}"]`) as HTMLInputElement).value}`];
    }
    return [];
  });
}

async function save(user: User): Promise<void> {
  await waitFor(() => expect(submitButton()).toBeEnabled());
  await user.click(submitButton());
  await waitFor(() => expect(posts(CREATE)).toHaveLength(1));
}

async function addGroup(user: User, name: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: qr('lineGroups.addGroup') }));
  const names = screen.getAllByRole('textbox', { name: qr('lineGroups.groupName') });
  await user.type(names[names.length - 1]!, name);
}

async function addSeparatorIn(user: User, section: HTMLElement | null, title: string): Promise<void> {
  const scope = section ? within(section) : screen;
  await user.click(scope.getByRole('button', { name: qr('quoteLines.separator.add') }));
  // The new title has the focus.
  await waitFor(() =>
    expect((document.activeElement as HTMLInputElement | null)?.getAttribute('aria-label')).toBe(qr('quoteLines.separator.titleLabel')),
  );
  await user.keyboard(title);
}

// ---------------------------------------------------------------- cases

describe('RfqCreatePage — quote lines (spec 208, T072)', () => {
  // Defect (sixth review round): a separator's handle read "Move line Separator: X" and its menu
  // "Move Separator: X" ("Przenieś pozycję Separator: X"): the line names composed around the label.
  it('names a separator’s handle and menu naturally and apart, and announces its moves by its title', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1)]);
    await addSeparatorIn(user, null, 'Spares');
    const handle = screen.getByRole('button', { name: 'Reorder separator “Spares”' });
    expect(screen.getByRole('button', { name: 'Move separator “Spares”' })).not.toBe(handle);
    expect(screen.queryByRole('button', { name: /Move line Separator|Move Separator:/ })).toBeNull();
    handle.focus();
    await user.keyboard(' ');
    await waitFor(() => expect(document.body).toHaveTextContent(/Separator “Spares” lifted in /));
    await user.keyboard('{Escape}');
    // Polish: as natural, and the two names apart.
    const pl = readBundle('packages/modules/quote_requests/i18n/pl.json');
    expect(fill(pl['quoteLines.separator.handle']!, { title: 'Części' })).toBe('Zmień położenie separatora „Części”');
    expect(fill(pl['quoteLines.separator.moveMenu']!, { title: 'Części' })).toBe('Przenieś separator „Części”');
    expect(fill(pl['lineGroups.announce.grabbed']!, { name: fill(pl['quoteLines.separator.ariaRow']!, { title: 'Części' }), section: 'Bez grupy', index: 2, total: 2 })).toBe(
      'Podniesiono separator „Części” w sekcji Bez grupy, pozycja 2 z 2.',
    );
    expect(fill(pl['lineGroups.announce.atStart']!, { name: fill(pl['quoteLines.separator.ariaRow']!, { title: 'Części' }) })).toBe(
      'To już pierwsze miejsce: separator „Części”.',
    );
  });

  // Defect: the page reads only the products from a confirm and gives every line quantity 1, or
  // confirms one product at a time, so twenty products cost twenty round trips.
  it('creates 20 picked products with their distinct quantities in one confirm and one save (SC-001)', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    const picks = Array.from({ length: 20 }, (_, i) => product(i + 1, i + 1));
    await pick(user, browseButton(), picks);

    expect(browserOpenings).toBe(1);
    await waitFor(() => expect(priceInput('Widget 20')).toHaveValue('10.00'));
    await save(user);
    expect(createBody().items).toEqual(
      // Widget 09 has no price: saved without one (FR-013).
      picks.map((p) => ({ productId: p.id, quantity: p.quantity, ...(p.id === productId(9) ? {} : { agreedUnitPrice: 10 }) })),
    );
  });

  // Defect: a section's *Add products* opens a browser without the quote's flags, or its picks land
  // ungrouped, out of pick order, or without their no-fixed-price mark.
  it('opens Add products of a section with the quote flags, and lands the picks there in pick order', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1)]);
    await addGroup(user, 'Hall A');

    await pick(user, within(rowgroup('Hall A')).getByRole('button', { name: qr('quoteLines.picker.addProducts') }), [
      product(9, 7, { noFixedPrice: true }),
      product(1, 2),
    ]);

    expect(browserProps).toMatchObject({
      quantities: true,
      attributeFilters: true,
      alreadyAddedSelectable: true,
      showNoFixedPriceMarker: true,
      alreadyAddedIds: [productId(1)],
    });
    expect(displayed()).toEqual(['Widget 09', 'Widget 01', 'Widget 01']);
    expect(within(rowgroup('Hall A')).getAllByText(/Widget/, { selector: '[data-line-name]' }).map((el) => el.textContent)).toEqual([
      'Widget 09',
      'Widget 01',
    ]);
    await waitFor(() => expect(within(lineRow('Widget 09')).getByText(core('rfqCreate.line.priceMissing'))).toBeInTheDocument());
    expect(lineRow('Widget 09').querySelector('[data-no-fixed-price]')).not.toBeNull();
    expect(within(rowgroup('Hall A')).getAllByRole('textbox', { name: new RegExp(`^${core('rfqCreate.field.quantity')} Widget`) }).map((el) => (el as HTMLInputElement).value)).toEqual([
      '7',
      '2',
    ]);

    await save(user);
    const body = createBody();
    const hall = body.groups![0]!.key;
    expect(body.items).toEqual([
      { productId: productId(9), quantity: 7, groupKey: hall },
      { productId: productId(1), quantity: 2, agreedUnitPrice: 10, groupKey: hall },
      { productId: productId(1), quantity: 1, agreedUnitPrice: 10, groupKey: null },
    ]);
  });

  // Defect: the description is kept on screen but never sent, sent untrimmed or blank, or sent on
  // the neighbouring line.
  it('sends each line’s description, trimmed, and none for a line whose description was cleared (US1)', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1), product(2), product(3)]);

    await user.type(descriptionOf('Widget 02'), '  Mounted on the north wall  ');
    await user.type(descriptionOf('Widget 03'), 'First text');
    await user.clear(descriptionOf('Widget 03'));
    await user.type(descriptionOf('Widget 01'), 'Old');
    await user.clear(descriptionOf('Widget 01'));
    await user.type(descriptionOf('Widget 01'), 'Replaced');
    await user.clear(descriptionOf('Widget 03'));

    await save(user);
    expect(createBody().items.map((item) => item.lineDescription)).toEqual(['Replaced', 'Mounted on the north wall', undefined]);
    expect('lineDescription' in createBody().items[2]!).toBe(false);
  });

  // Defect: a description over 2000 characters is sent and refused, instead of holding the save
  // back while the field says why.
  it('holds the save back while a description is over 2000 characters', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1)]);
    await waitFor(() => expect(submitButton()).toBeEnabled());

    await user.click(descriptionOf('Widget 01'));
    await user.paste('x'.repeat(2001));
    expect(submitButton()).toBeDisabled();
    await user.type(descriptionOf('Widget 01'), '{Backspace}');
    await waitFor(() => expect(submitButton()).toBeEnabled());
  });

  // Defect: `Number` reads `1e3` and `+5`, which the field refuses, so the save sent a refused price.
  it.each(['1e3', '+5', '12,5x', '1,00001'])('holds the save back while a price reads %s, and takes a decimal comma', async (typed) => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1)]);
    await waitFor(() => expect(submitButton()).toBeEnabled());

    await user.clear(priceInput('Widget 01'));
    await user.type(priceInput('Widget 01'), typed);
    expect(submitButton()).toBeDisabled();
    await user.clear(priceInput('Widget 01'));
    await user.type(priceInput('Widget 01'), '12,5');
    expect(submitButton()).toBeEnabled();
  });

  // Defect: a separator is shown but not sent, or sent with the line index of the displayed rows
  // (counting separators, or another section's lines) rather than the lines sent before it.
  it('inserts, renames, moves and removes separators, and sends them where they stand (US5)', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1), product(2), product(3)]);
    await addGroup(user, 'Hall A');
    await user.click(screen.getByRole('button', { name: qr('lineGroups.moveLine', { name: 'Widget 02' }) }));
    await user.click(await screen.findByRole('menuitem', { name: 'Hall A' }));

    await addSeparatorIn(user, rowgroup('Hall A'), 'Hall fittings');
    await addSeparatorIn(user, rowgroup(qr('lineGroups.ungrouped')), 'Spare parts');
    await addSeparatorIn(user, rowgroup(qr('lineGroups.ungrouped')), 'Remove me');
    expect(displayed()).toEqual(['Widget 02', '§Hall fittings', 'Widget 01', 'Widget 03', '§Spare parts', '§Remove me']);

    // Rename, then move "Spare parts" up between the two ungrouped lines from its handle.
    const spare = separatorTitles().find((input) => input.value === 'Spare parts')!;
    await user.clear(spare);
    await user.type(spare, 'Spares');
    // The separator's handle is named by its title, as on *Modify* (sixth review round).
    const handle = screen.getByRole('button', {
      name: qr('quoteLines.separator.handle', { title: 'Spares' }),
    });
    handle.focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(displayed()).toEqual(['Widget 02', '§Hall fittings', 'Widget 01', '§Spares', 'Widget 03', '§Remove me']);

    // Move "Hall fittings" to Ungrouped through its menu, then remove "Remove me".
    await user.click(
      screen.getByRole('button', {
        name: qr('quoteLines.separator.moveMenu', { title: 'Hall fittings' }),
      }),
    );
    await user.click(await screen.findByRole('menuitem', { name: qr('lineGroups.ungrouped') }));
    await user.click(screen.getByRole('button', { name: qr('quoteLines.separator.remove', { title: 'Remove me' }) }));
    expect(displayed()).toEqual(['Widget 02', 'Widget 01', '§Spares', 'Widget 03', '§Hall fittings']);
    // The removed row's next neighbour takes the focus, never the page.
    expect(separatorTitles().find((input) => input.value === 'Hall fittings')).toHaveFocus();

    await save(user);
    const body = createBody();
    const hall = body.groups![0]!.key;
    expect(body.items.map((item) => [item.productId, item.groupKey])).toEqual([
      [productId(2), hall],
      [productId(1), null],
      [productId(3), null],
    ]);
    expect(body.separators).toEqual([
      { title: 'Spares', groupKey: null, lineIndex: 1 },
      { title: 'Hall fittings', groupKey: null, lineIndex: 2 },
    ]);
  });

  // Defect: without a group the editor has no section footer, so a separator cannot be added, or
  // one with a blank title is sent and refused.
  // Defect (review round, F): *Add separator* wrote a whole array built from the last render, so a
  // price answer applied but not rendered yet was overwritten, and never asked for again.
  it('keeps a price answer that lands in the same tick as Add separator', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    heldPrices = [];
    await pick(user, browseButton(), [product(1)]);
    await waitFor(() => expect(heldPrices).toHaveLength(1));
    const addSeparator = screen.getByRole('button', { name: qr('quoteLines.separator.add') });
    // The answer is applied and, before React renders it, the separator is added.
    await act(async () => {
      heldPrices![0]!();
      for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
      fireEvent.click(addSeparator);
    });
    expect(priceInput('Widget 01')).toHaveValue('10.00');
    expect(displayed()).toEqual(['Widget 01', '§']);
  });

  // Defect (second review round): the editor's onChange wrote its whole array of rows, the one it
  // rendered with, so a price answer applied in the same tick as a move was overwritten.
  it('keeps a price answer that lands in the same tick as a move', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    heldPrices = [];
    await pick(user, browseButton(), [product(1), product(2)]);
    // Issue #3742 — the two lines picked together are asked in one call, answered together.
    await waitFor(() => expect(heldPrices).toHaveLength(1));
    const handle = screen.getByRole('button', { name: qr('lineGroups.announce.handle', { name: 'Widget 01' }) });
    // The lines' answer is applied and, before React renders it, the first line is moved down.
    await act(async () => {
      heldPrices![0]!();
      for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
      fireEvent.keyDown(handle, { key: 'ArrowDown', altKey: true });
    });
    expect(displayed()).toEqual(['Widget 02', 'Widget 01']);
    expect(priceInput('Widget 01')).toHaveValue('10.00');
  });

  // Defect (review round): without a group the rows had no handle, so the separator stayed last and
  // headed nothing.
  it('adds a separator to an ungrouped list, holds the save back while its title is blank, and moves it above the first line by keyboard', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1), product(2)]);
    await waitFor(() => expect(submitButton()).toBeEnabled());

    await user.click(screen.getByRole('button', { name: qr('quoteLines.separator.add') }));
    expect(submitButton()).toBeDisabled();
    await user.keyboard('Accessories');
    expect(displayed()).toEqual(['Widget 01', 'Widget 02', '§Accessories']);
    // *Split line* is not offered on a separator, nor *Move to group* while there is no group.
    const separatorRow = separatorTitles()[0]!.closest('tr')!;
    expect(within(separatorRow).queryByRole('button', { name: /split/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /to group/i })).toBeNull();

    screen
      .getByRole('button', {
        name: qr('quoteLines.separator.handle', { title: 'Accessories' }),
      })
      .focus();
    await user.keyboard(' {ArrowUp}{ArrowUp} ');
    expect(displayed()).toEqual(['§Accessories', 'Widget 01', 'Widget 02']);

    await save(user);
    expect(createBody().separators).toEqual([{ title: 'Accessories', groupKey: null, lineIndex: 0 }]);
    expect(createBody().items.map((item) => item.productId)).toEqual([productId(1), productId(2)]);
    expect('groups' in createBody()).toBe(false);
  });

  // Defect: the refusal's index is read against the displayed rows (separators counted, flat
  // order), so the message lands on another line or on nothing.
  it('shows a refused description and a refused separator on their own rows, by the index sent (US1-5)', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    // Widget 01 is added first, Widget 02 then into Hall A: the page holds them in that order, but
    // shows and sends Widget 02 first. Separators: "Hall" in Hall A, "First" and "Second" ungrouped.
    await pick(user, browseButton(), [product(1)]);
    await addGroup(user, 'Hall A');
    await pick(user, within(rowgroup('Hall A')).getByRole('button', { name: qr('quoteLines.picker.addProducts') }), [product(2)]);
    await addSeparatorIn(user, rowgroup('Hall A'), 'Hall');
    await addSeparatorIn(user, rowgroup(qr('lineGroups.ungrouped')), 'First');
    await addSeparatorIn(user, rowgroup(qr('lineGroups.ungrouped')), 'Second');
    expect(displayed()).toEqual(['Widget 02', '§Hall', 'Widget 01', '§First', '§Second']);
    await user.type(descriptionOf('Widget 01'), 'Refused');
    await user.type(descriptionOf('Widget 02'), 'Fine');

    createAnswer = () =>
      Promise.reject(
        new ApiError(400, {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'The request is not valid.',
            details: [
              { path: 'items.1.lineDescription', issue: 'Too long' },
              { path: 'separators.1.lineIndex', issue: 'Past the last line of its section.' },
            ],
          },
        }),
      );
    await save(user);

    expect(createBody().separators).toEqual([
      { title: 'Hall', groupKey: createBody().groups![0]!.key, lineIndex: 1 },
      { title: 'First', groupKey: null, lineIndex: 1 },
      { title: 'Second', groupKey: null, lineIndex: 1 },
    ]);
    const tooLong = qr('quoteLines.description.tooLong', { max: 2000 });
    expect(within(detailRow('Widget 01')).getByText(tooLong)).toBeInTheDocument();
    expect(descriptionOf('Widget 01')).toHaveAttribute('aria-invalid', 'true');
    expect(within(detailRow('Widget 02')).queryByText(tooLong)).toBeNull();
    // The first field in error takes the focus (in display order: Hall A, then Ungrouped).
    await waitFor(() => expect(descriptionOf('Widget 01')).toHaveFocus());
    const titled = (title: string): HTMLInputElement => separatorTitles().find((input) => input.value === title)!;
    expect(titled('First')).toHaveAttribute('aria-invalid', 'true');
    // Translated, never the server's own wording (spec 208 review: the shared `line-refusals` helper).
    expect(within(titled('First').closest('tr')!).getByText(qr('quoteLines.separator.refused'))).toBeInTheDocument();
    expect(within(titled('First').closest('tr')!).queryByText('Past the last line of its section.')).toBeNull();
    expect(titled('Hall')).not.toHaveAttribute('aria-invalid');
    expect(titled('Second')).not.toHaveAttribute('aria-invalid');

    // Editing the field clears its mark.
    await user.type(descriptionOf('Widget 01'), '!');
    expect(within(detailRow('Widget 01')).queryByText(tooLong)).toBeNull();
  });

  // Defect: suggestions are asked for the wrong products, not at all, again for a line added from
  // the panel (replacing the list being worked through), or the accessory lands at the end of the
  // quote instead of after its suggester.
  it('suggests accessories for a confirmed batch and adds one after its first suggester, in that line’s group (US4)', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    cableSuggestedBy = [productId(2), productId(3)];
    await pick(user, browseButton(), [product(1), product(2), product(3)]);
    await waitFor(() => expect(posts(SUGGEST)).toEqual([{ productIds: [productId(1), productId(2), productId(3)] }]));

    const region = { name: qr('quoteLines.accessories.title') };
    expect(
      within(await screen.findByRole('region', region)).getByText(qr('quoteLines.accessories.suggestedBy', { names: 'Widget 02, Widget 03' })),
    ).toBeInTheDocument();

    // The first suggester moves into a group meanwhile: the accessory follows it there. The panel
    // stays with the section the batch went into, now the Ungrouped section's footer.
    await addGroup(user, 'Hall A');
    for (const name of ['Widget 02', 'Widget 03']) {
      await user.click(screen.getByRole('button', { name: qr('lineGroups.moveLine', { name }) }));
      await user.click(await screen.findByRole('menuitem', { name: 'Hall A' }));
    }
    const panel = within(rowgroup(qr('lineGroups.ungrouped'))).getByRole('region', region);
    const quantity = within(panel).getByRole('spinbutton', { name: qr('quoteLines.accessories.quantity', { name: 'Cable' }) });
    await user.clear(quantity);
    await user.type(quantity, '3');
    await user.click(within(panel).getByRole('button', { name: qr('quoteLines.accessories.addNamed', { name: 'Cable' }) }));

    expect(displayed()).toEqual(['Widget 02', 'Cable', 'Widget 03', 'Widget 01']);
    expect(within(rowgroup('Hall A')).getByText('Cable', { selector: '[data-line-name]' })).toBeInTheDocument();
    expect(qtyInput('Cable')).toHaveValue('3');
    // Marked as already on the quote, and nothing asked again.
    expect(within(panel).getByText(qr('quoteLines.accessories.alreadyOnQuote'))).toBeInTheDocument();
    expect(posts(SUGGEST)).toHaveLength(1);

    await save(user);
    const hall = createBody().groups![0]!.key;
    expect(createBody().items.map((item) => [item.productId, item.quantity, item.groupKey])).toEqual([
      [productId(2), 1, hall],
      [CABLE.id, 3, hall],
      [productId(3), 1, hall],
      [productId(1), 1, null],
    ]);
  });

  // Defect: a product chosen in the quick search is never asked for accessories, or a dismissed
  // panel still adds a line; an accessory whose suggester was removed is lost.
  it('suggests for a quick-search pick, adds nothing on dismiss, and adds at the section end once the suggester is gone', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    cableSuggestedBy = [productId(1)];
    const quick = screen.getByRole('combobox', { name: core('rfqCreate.items.quickSearch') });
    await user.type(quick, 'Widget 01');
    await user.click(await screen.findByRole('option', { name: /Widget 01/ }));
    await waitFor(() => expect(posts(SUGGEST)).toEqual([{ productIds: [productId(1)] }]));
    let panel = await screen.findByRole('region', { name: qr('quoteLines.accessories.title') });
    await user.click(within(panel).getByRole('button', { name: qr('quoteLines.accessories.dismiss') }));
    expect(screen.queryByRole('region', { name: qr('quoteLines.accessories.title') })).toBeNull();
    expect(displayed()).toEqual(['Widget 01']);

    await pick(user, browseButton(), [product(1), product(2)]);
    await waitFor(() => expect(posts(SUGGEST)).toHaveLength(2));
    panel = await screen.findByRole('region', { name: qr('quoteLines.accessories.title') });
    await user.click(screen.getAllByRole('button', { name: qr('quoteLines.line.remove', { name: 'Widget 01' }) })[1]!);
    expect(displayed()).toEqual(['Widget 01', 'Widget 02']);
    await user.click(within(panel).getByRole('button', { name: qr('quoteLines.accessories.addNamed', { name: 'Cable' }) }));
    expect(displayed()).toEqual(['Widget 01', 'Widget 02', 'Cable']);
  });

  // Defect (fourth review round): at 390 px the quick search's list was the field's width and cut
  // product names; it asks for the picker's wide list, as Modify's product field does.
  it('opens the quick search on the picker’s wide list: at least 24rem within the viewport, names on two lines', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    const quick = screen.getByRole('combobox', { name: core('rfqCreate.items.quickSearch') });
    await user.type(quick, 'Widget 01');
    const option = await screen.findByRole('option', { name: /Widget 01/ });
    expect(screen.getByRole('listbox').className).toContain('min-w-[min(24rem,calc(100vw-5rem))]');
    expect(within(option).getByText('Widget 01').className).toContain('line-clamp-2');
  });

  // Defect: the catalogue is asked without the chosen channel, or not asked again when the
  // channel changes, so thumbnails and visibility answer another channel.
  it('reads the line catalogue for the unsaved lines on the chosen channel, and again after a channel change (FR-005)', async () => {
    channelIds = [CHANNEL_A, CHANNEL_B];
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    const channel = await screen.findByRole('combobox', { name: core('rfqCreate.field.salesChannel') });
    await user.click(channel);
    await user.click(await screen.findByRole('option', { name: /Channel 0/ }));
    await pick(user, browseButton(), [product(1), product(2)]);

    await waitFor(() =>
      expect(posts(CATALOG)).toContainEqual({
        salesChannelId: CHANNEL_A,
        lines: [
          { productId: productId(1), variantId: null },
          { productId: productId(2), variantId: null },
        ],
      }),
    );
    await waitFor(() => expect(within(lineRow('Widget 02')).getByText('Colour 02')).toBeInTheDocument());
    expect(screen.getByRole('columnheader', { name: 'Colour' })).toBeInTheDocument();

    await user.click(channel);
    await user.click(await screen.findByRole('option', { name: /Channel 1/ }));
    await waitFor(() => expect(posts(CATALOG).some((body) => body.salesChannelId === CHANNEL_B)).toBe(true));
    expect(posts(CATALOG).find((body) => body.salesChannelId === CHANNEL_B)!.lines).toHaveLength(2);
  });

  // Defect: the per-kind summary reads the picked quantities once and ignores later edits, or puts
  // a line the catalogue has not answered yet under Unclassified.
  it('keeps the kind summary on the unsaved quantities and prices, with unanswered lines not classified yet (US6)', async () => {
    kindOf = { [productId(1)]: 'tool' };
    holdCatalog = true;
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1, 2), product(2, 3)]);
    await waitFor(() => expect(heldCatalog.length).toBeGreaterThan(0));
    await waitFor(() => expect(priceInput('Widget 02')).toHaveValue('10.00'));
    // The kind is not known until the catalogue answers: no summary, and nothing Unclassified.
    expect(document.querySelector('[data-kind-summary]')).toBeNull();
    for (const release of heldCatalog.splice(0)) release();
    const summary = await waitFor(() => {
      const table = document.querySelector<HTMLTableElement>('[data-kind-summary]');
      expect(table).not.toBeNull();
      return table!;
    });
    const row = (label: string): string[] =>
      Array.from(within(summary).getByRole('rowheader', { name: label }).closest('tr')!.querySelectorAll('td')).map(
        (cell) => cell.textContent ?? '',
      );
    expect(row('Tool')).toEqual(['2', expect.stringContaining('20.00')]);
    expect(row(qr('quoteLines.kindSummary.unclassified'))).toEqual(['3', expect.stringContaining('30.00')]);

    await user.clear(qtyInput('Widget 01'));
    await user.type(qtyInput('Widget 01'), '4');
    // Issue #3742 — the new quantity's price is asked after the queue's short gathering window:
    // let it land before the price is typed over.
    await waitFor(() => expect(priceInput('Widget 01')).toHaveValue('10.00'));
    await user.clear(priceInput('Widget 01'));
    await user.type(priceInput('Widget 01'), '2.5');
    await waitFor(() => expect(row('Tool')).toEqual(['4', expect.stringContaining('10.00')]));

    // A line added while its catalogue answer is held is not classified yet.
    await pick(user, browseButton(), [product(3, 5)]);
    await waitFor(() => expect(heldCatalog.length).toBeGreaterThan(0));
    expect(row(qr('quoteLines.kindSummary.notClassifiedYet'))[0]).toBe('5');
  });

  // Defect: the spanning rows keep the old fixed column count, so a separator or a section row
  // stops short of the attribute columns.
  it('spans every rendered column with its separator and section rows when attribute columns show (U2)', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitForContact(CUSTOMER.id);
    await pick(user, browseButton(), [product(1)]);
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Colour' })).toBeInTheDocument());
    await addGroup(user, 'Hall A');
    await addSeparatorIn(user, rowgroup('Hall A'), 'Empty hall');

    const header = document.querySelector('thead tr')!;
    const columns = header.querySelectorAll('th').length;
    // Product, description, Colour, quantity, price, actions.
    expect(columns).toBe(6);
    const spans = Array.from(document.querySelectorAll('tbody [colspan]')).map((cell) => Number(cell.getAttribute('colspan')));
    expect(spans.length).toBeGreaterThan(3);
    expect(new Set(spans)).toEqual(new Set([columns]));
    // A separator in a group with no line says the customer does not see it.
    expect(within(rowgroup('Hall A')).getByText(qr('quoteLines.separator.hiddenEmptyGroup'))).toBeInTheDocument();
    // The product cell is the row's header.
    expect(lineRow('Widget 01').querySelector('th[scope="row"] [data-line-name]')).not.toBeNull();
  });

  // Defect: without `catalog:read` a section's *Add products* opens a browser that cannot list,
  // or the screen asks the catalogue and the suggestions routes it is refused by.
  it('without catalog:read disables Add products with the reason and asks neither the catalogue nor suggestions', async () => {
    const user = userEvent.setup();
    renderPage(['quote_requests:write', 'rfqs:handle', 'customers:read', 'organizations:read']);
    await waitForContact(CUSTOMER.id);
    // No product can be picked: a separator makes the list, then a group its sections.
    await user.click(screen.getByRole('button', { name: qr('quoteLines.separator.add') }));
    await user.keyboard('Notes');
    await addGroup(user, 'Hall A');
    const add = within(rowgroup('Hall A')).getByRole('button', { name: qr('quoteLines.picker.addProducts') });
    expect(add).toBeDisabled();
    expect(document.getElementById(add.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      core('productBrowser.trigger.noPermission'),
    );
    expect(posts(CATALOG)).toHaveLength(0);
    expect(posts(SUGGEST)).toHaveLength(0);
  });
});
