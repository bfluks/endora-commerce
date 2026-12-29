import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { renderWithI18n } from '../../helpers/render-with-i18n';
import { partyCandidatesAnswer } from '../../helpers/party-candidates';
import { adminSession, modulePresence, withSession } from '../../helpers/render-with-session';
import { answerEveryLine, type ResolveBody } from './price-resolve-answer';

/**
 * `specs/219-quote-base-document/` research R-13 with `specs/208-quote-line-editing/` — a quote based
 * on another one, on the create screen whose lines are 208's line table: a carried description is the
 * line's own description field, a carried separator an ordinary separator row, a carried line keeps
 * its `baseLineId` (sent once, never on a line added on the screen), and the copied prices follow
 * 219's currency rule. The bundles are the shipped English ones.
 */

const getSpy = vi.fn();
const postSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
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
  return { ...actual, useNavigate: () => vi.fn() };
});

/** What the stub product browser's confirm hands the page. */
let nextPicks: unknown[] = [];

vi.mock('@endora-commerce/admin-kit/components', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/components')>('@endora-commerce/admin-kit/components');
  return {
    ...actual,
    ProductBrowserDialog: (props: { open: boolean; onConfirm: (items: unknown[]) => void }) =>
      props.open ? (
        <div role="dialog" aria-label="browser">
          <button type="button" onClick={() => props.onConfirm(nextPicks)}>
            confirm-picks
          </button>
        </div>
      ) : null,
  };
});

const { RfqCreatePage } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqCreatePage');

function bundle(module: string): Record<string, string> {
  return JSON.parse(readFileSync(resolve(process.cwd(), `../packages/modules/${module}/i18n/en.json`), 'utf8')) as Record<string, string>;
}
const CORE_EN = bundle('_i18n');
const QUOTE_EN = bundle('quote_requests');
const fill = (value: string | undefined, key: string, params: Record<string, string | number>): string => {
  if (value === undefined) throw new Error(`no key ${key}`);
  return value.replace(/\{(\w+)\}/g, (_m, name: string) => String(params[name] ?? `{${name}}`));
};
const core = (key: string, params: Record<string, string | number> = {}): string => fill(CORE_EN[key], key, params);
const quote = (key: string, params: Record<string, string | number> = {}): string => fill(QUOTE_EN[key], key, params);

const BASE_ID = '00000000-0000-4000-8000-0000000000aa';
const BASE_NUMBER = 'QR-000007';
const ORGANIZATION_ID = '00000000-0000-4000-8000-0000000000a1';
const PLN_CHANNEL = '00000000-0000-4000-8000-00000000ccc1';
const EUR_CHANNEL = '00000000-0000-4000-8000-00000000ccc2';
const DRAFT = `/api/v1/admin/quote-requests/${BASE_ID}/derivation-draft`;
const CREATE = '/api/v1/admin/quote-requests';
const LINE_CATALOG = '/api/v1/admin/quote-requests/line-catalog';
const ACCESSORIES = '/api/v1/admin/quote-requests/accessory-suggestions';
const CUSTOMER = {
  id: '00000000-0000-4000-8000-0000000c0001',
  email: 'jan@acme.test',
  firstName: 'Jan',
  lastName: 'Kowalski',
  organizationId: ORGANIZATION_ID,
  organizationName: 'Acme',
};
const WIDGET = '00000000-0000-4000-8000-00000000f001';
const GADGET = '00000000-0000-4000-8000-00000000f002';
const WIDGET_RED = '00000000-0000-4000-8000-00000000e001';
const WIDGET_LINE = '00000000-0000-4000-8000-00000000b101';
const GADGET_LINE = '00000000-0000-4000-8000-00000000b102';
const GROUP = 'base-group-1';
/** The carried Widget line: its variant goes with its name, as on Overview (208 §2a). */
const RED = 'Widget (Red)';

/** A base with a group (Widget in it), an ungrouped Gadget, a separator in each section and copied prices. */
function draft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    baseQuote: { id: BASE_ID, businessId: BASE_NUMBER, status: 'Pending' },
    organizationId: ORGANIZATION_ID,
    customerAccountId: CUSTOMER.id,
    payerOrganizationId: ORGANIZATION_ID,
    salesChannelId: PLN_CHANNEL,
    currency: 'PLN',
    headerNote: null,
    customFieldValues: {},
    groups: [{ key: GROUP, name: 'Fasteners' }],
    lines: [
      {
        baseLineId: WIDGET_LINE,
        productId: WIDGET,
        productName: 'Widget',
        variantId: WIDGET_RED,
        variantLabel: 'Red',
        packagingUnitName: 'Box',
        packagingUnitBaseQuantity: 12,
        quantity: 3,
        agreedUnitPrice: 8,
        lineNote: 'Deliver in May',
        lineDescription: 'Painted on request',
        groupKey: GROUP,
      },
      {
        baseLineId: GADGET_LINE,
        productId: GADGET,
        productName: 'Gadget',
        variantId: null,
        variantLabel: null,
        packagingUnitName: null,
        packagingUnitBaseQuantity: null,
        quantity: 2,
        agreedUnitPrice: 5,
        lineNote: null,
        lineDescription: null,
        groupKey: null,
      },
    ],
    separators: [
      { title: 'Fixings', groupKey: GROUP, lineIndex: 0 },
      { title: 'Spares', groupKey: null, lineIndex: 0 },
    ],
    leftOutLines: [],
    baseQuoteOnShareDefault: 'close',
    ...overrides,
  };
}

let channels: Array<{ id: string; name: string; currency: string }>;

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
  nextPicks = [];
  channels = [{ id: PLN_CHANNEL, name: 'Wholesale', currency: 'PLN' }];
  getSpy.mockImplementation((path: string) => {
    if (path === DRAFT) return Promise.resolve({ data: draft() });
    if (path === '/api/v1/admin/quote-requests/create-defaults') return Promise.resolve({ data: { validityDays: 30 } });
    if (/\/api\/v1\/admin\/organizations\/[^/]+\/sales-channels$/.test(path)) {
      return Promise.resolve({
        data: {
          organizationId: ORGANIZATION_ID,
          assignedSalesChannelIds: channels.map((c) => c.id),
          options: channels.map((c) => ({ id: c.id, code: c.name.toLowerCase(), name: { 'en-US': c.name }, active: true, systemDefault: false, defaultCurrency: c.currency })),
        },
      });
    }
    const parties = partyCandidatesAnswer(path, [CUSTOMER]);
    if (parties) return parties;
    return Promise.resolve({ data: [] });
  });
  postSpy.mockImplementation((path: string, body?: unknown) => {
    if (path === '/api/v1/admin/price-books/resolve') return Promise.resolve(answerEveryLine(body as ResolveBody, () => '99.00'));
    if (path === LINE_CATALOG) return Promise.resolve({ data: { columns: [], kind: null, entries: {} } });
    if (path === ACCESSORIES) return Promise.resolve({ data: { suggestions: [] } });
    if (path === CREATE) return Promise.resolve({ data: { id: '00000000-0000-4000-8000-0000000000bb', businessId: 'QR-000008', version: 1 } });
    return Promise.resolve({ data: {} });
  });
});

function renderPage(): void {
  renderWithI18n(
    withSession(
      <MemoryRouter initialEntries={[`/quote-requests/new?baseQuoteId=${BASE_ID}`]}>
        <RfqCreatePage />
      </MemoryRouter>,
      { session: adminSession({ permissions: ['*'] }), presence: modulePresence({ present: ['quote_requests'] }) },
    ),
    { core: CORE_EN, quote_requests: QUOTE_EN },
  );
}

const saveButton = (): HTMLElement => screen.getByRole('button', { name: core('rfqCreate.submit') });
const priceOf = (name: string): HTMLInputElement =>
  screen.getByRole('spinbutton', { name: `${core('rfqCreate.field.agreedUnitPrice')} ${name}` }) as HTMLInputElement;
const descriptionOf = (name: string): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: quote('quoteLines.line.descriptionOf', { name }) }) as HTMLTextAreaElement;
const separatorTitle = (title: string): HTMLInputElement => screen.getByDisplayValue(title) as HTMLInputElement;
const creates = (): Array<Record<string, unknown>> =>
  postSpy.mock.calls.filter(([path]) => path === CREATE).map(([, body]) => body as Record<string, unknown>);
/** A line's row by its whole shown name, the variant beside it included. */
const rowOf = (name: string): HTMLElement =>
  screen.getByText((_content, element) => element?.matches('[data-line-name]') === true && element.textContent === name).closest('tr') as HTMLElement;

async function opened(): Promise<void> {
  renderPage();
  await screen.findByRole('heading', { name: quote('base.create.title', { id: BASE_NUMBER }) });
  await waitFor(() => expect(saveButton()).toBeEnabled());
}

async function saved(): Promise<Record<string, unknown>> {
  await waitFor(() => expect(saveButton()).toBeEnabled());
  await userEvent.click(saveButton());
  await waitFor(() => expect(creates()).toHaveLength(1));
  return creates()[0]!;
}

describe('RfqCreatePage — a base quote’s lines in the quote line table (219 R-13)', () => {
  it('a carried separator is an ordinary separator row at the base’s place, in each section', async () => {
    await opened();
    // In the group, before Widget; ungrouped, before Gadget.
    expect(rowOf(RED).previousElementSibling).toBe(separatorTitle('Fixings').closest('tr'));
    expect(rowOf('Gadget').previousElementSibling).toBe(separatorTitle('Spares').closest('tr'));
    // Renamed and removed with the separator row's own controls, as any separator.
    expect(screen.getByRole('button', { name: quote('quoteLines.separator.remove', { title: 'Spares' }) })).toBeInTheDocument();
    // The facts that stay read-only are under the product name; the description is not among them.
    const facts = rowOf(RED).querySelector('[data-carried-facts]') as HTMLElement;
    expect(facts).toHaveTextContent(quote('base.create.packaging', { name: 'Box', quantity: 12 }));
    expect(facts).not.toHaveTextContent('Painted on request');
    // The variant beside the name and the customer's note labelled (208 §2a), as on Overview.
    expect(rowOf(RED).querySelector('[data-line-note]')).toHaveTextContent('Deliver in May');
    // The line catalogue is asked for the carried line's variant, else for the product.
    await waitFor(() => expect(postSpy.mock.calls.some(([path]) => path === LINE_CATALOG)).toBe(true));
    const asked = postSpy.mock.calls.filter(([path]) => path === LINE_CATALOG).at(-1)![1] as { lines: unknown[] };
    expect(asked.lines).toEqual(
      expect.arrayContaining([
        { productId: WIDGET, variantId: WIDGET_RED },
        { productId: GADGET, variantId: null },
      ]),
    );
    // Carried lines were not just added: no accessory is suggested for them.
    expect(postSpy.mock.calls.some(([path]) => path === ACCESSORIES)).toBe(false);
  });

  it('an edited description, a renamed and a moved separator: the exact body sent', async () => {
    await opened();
    const description = descriptionOf(RED);
    await userEvent.clear(description);
    await userEvent.type(description, '  Painted blue  ');
    const fixings = separatorTitle('Fixings');
    await userEvent.clear(fixings);
    await userEvent.type(fixings, 'Bolts');
    // The ungrouped separator moves below Gadget with its menu (no dragging needed).
    const spares = separatorTitle('Spares').closest('tr') as HTMLElement;
    await userEvent.click(
      within(spares).getByRole('button', { name: quote('quoteLines.separator.moveMenu', { title: 'Spares' }) }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: quote('lineGroups.moveLineDown') }));
    await waitFor(() => expect(rowOf('Gadget').nextElementSibling?.nextElementSibling).toBe(separatorTitle('Spares').closest('tr')));
    const body = await saved();
    expect(body['groups']).toEqual([{ key: GROUP, name: 'Fasteners' }]);
    expect(body['items']).toEqual([
      {
        productId: WIDGET,
        quantity: 3,
        agreedUnitPrice: 8,
        groupKey: GROUP,
        lineDescription: 'Painted blue',
        baseLineId: WIDGET_LINE,
        lineNote: 'Deliver in May',
      },
      { productId: GADGET, quantity: 2, agreedUnitPrice: 5, groupKey: null, baseLineId: GADGET_LINE },
    ]);
    expect(body['separators']).toEqual([
      { title: 'Bolts', groupKey: GROUP, lineIndex: 0 },
      { title: 'Spares', groupKey: null, lineIndex: 1 },
    ]);
    expect(body).toMatchObject({ baseQuoteRequestId: BASE_ID, baseQuoteOnShare: 'close', salesChannelId: PLN_CHANNEL });
  });

  it('a cleared description and a removed separator are left out, as on any line', async () => {
    await opened();
    await userEvent.clear(descriptionOf(RED));
    await userEvent.type(descriptionOf(RED), '   ');
    await userEvent.click(screen.getByRole('button', { name: quote('quoteLines.separator.remove', { title: 'Fixings' }) }));
    const body = await saved();
    const items = body['items'] as Array<Record<string, unknown>>;
    expect(items[0]).not.toHaveProperty('lineDescription');
    expect(items[0]).toMatchObject({ baseLineId: WIDGET_LINE, lineNote: 'Deliver in May' });
    expect(body['separators']).toEqual([{ title: 'Spares', groupKey: null, lineIndex: 0 }]);
  });

  it('a carried line moved to another section keeps its base line; the same product added again sends none', async () => {
    // The create screen has no *Split line* (only *Modify* has); the copy a representative can make
    // here is the product added again, and the server refuses a base line named twice.
    await opened();
    const widget = rowOf(RED);
    await userEvent.click(within(widget).getByRole('button', { name: quote('lineGroups.moveLine', { name: RED }) }));
    await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(quote('lineGroups.ungrouped')) }));
    nextPicks = [{ id: WIDGET, sku: 'WID-1', slug: 'widget', name: 'Widget', status: 'active', type: 'simple', quantity: 4 }];
    const ungroupedAdd = screen.getAllByRole('button', { name: quote('quoteLines.picker.addProducts') }).at(-1)!;
    await userEvent.click(ungroupedAdd);
    await userEvent.click(await screen.findByRole('button', { name: 'confirm-picks' }));
    await waitFor(() => expect(screen.getAllByText(/^Widget/, { selector: '[data-line-name]' })).toHaveLength(2));
    // The added product is suggested its accessories; the carried lines never were.
    await waitFor(() => expect(postSpy.mock.calls.filter(([path]) => path === ACCESSORIES)).toHaveLength(1));
    expect((postSpy.mock.calls.find(([path]) => path === ACCESSORIES)![1] as { productIds: string[] }).productIds).toEqual([WIDGET]);
    const body = await saved();
    const items = body['items'] as Array<Record<string, unknown>>;
    const named = items.map((item) => item['baseLineId']).filter((id) => id !== undefined);
    expect(named).toHaveLength(new Set(named).size);
    expect(named.sort()).toEqual([GADGET_LINE, WIDGET_LINE].sort());
    const widgets = items.filter((item) => item['productId'] === WIDGET);
    expect(widgets).toHaveLength(2);
    expect(widgets.find((item) => item['baseLineId'] === WIDGET_LINE)).toMatchObject({ groupKey: null, lineDescription: 'Painted on request' });
    const added = widgets.find((item) => item['baseLineId'] === undefined)!;
    expect(added).toMatchObject({ quantity: 4, groupKey: null });
    expect(added).not.toHaveProperty('lineNote');
    expect(added).not.toHaveProperty('lineDescription');
  });

  it('a channel of another currency clears the copied prices, says so, and keeps descriptions and separators', async () => {
    channels = [
      { id: PLN_CHANNEL, name: 'Wholesale', currency: 'PLN' },
      { id: EUR_CHANNEL, name: 'Export', currency: 'EUR' },
    ];
    // No price on the new channel, so the cleared fields stay empty.
    postSpy.mockImplementation((path: string, body?: unknown) => {
      if (path === '/api/v1/admin/price-books/resolve') return Promise.resolve(answerEveryLine(body as ResolveBody, () => null));
      if (path === LINE_CATALOG) return Promise.resolve({ data: { columns: [], kind: null, entries: {} } });
      if (path === CREATE) return Promise.resolve({ data: { id: '00000000-0000-4000-8000-0000000000bb', version: 1 } });
      return Promise.resolve({ data: {} });
    });
    await opened();
    // Control: on the base's channel the copied prices hold and no price is asked for.
    expect(priceOf(RED)).toHaveValue(8);
    expect(postSpy.mock.calls.some(([path]) => path === '/api/v1/admin/price-books/resolve')).toBe(false);
    await userEvent.click(screen.getByLabelText(core('rfqCreate.field.salesChannel')));
    await userEvent.click(await screen.findByRole('option', { name: /Export/ }));
    await waitFor(() => expect(priceOf(RED)).toHaveValue(null));
    expect(priceOf('Gadget')).toHaveValue(null);
    expect(screen.getByText(quote('base.create.pricesCleared'))).toHaveAttribute('role', 'status');
    // The cleared lines are asked their price on the new channel, as any line without one — both
    // lines, together in one call since issue #3742 batches them.
    await waitFor(() =>
      expect(
        postSpy.mock.calls
          .filter(([path, payload]) => path === '/api/v1/admin/price-books/resolve' && (payload as { salesChannelId?: string }).salesChannelId === EUR_CHANNEL)
          .flatMap(([, payload]) => (payload as ResolveBody).lines),
      ).toHaveLength(2),
    );
    expect(descriptionOf(RED)).toHaveValue('Painted on request');
    expect(separatorTitle('Fixings')).toBeInTheDocument();
    expect(separatorTitle('Spares')).toBeInTheDocument();
    const body = await saved();
    expect(body['salesChannelId']).toBe(EUR_CHANNEL);
    const items = body['items'] as Array<Record<string, unknown>>;
    expect(items.every((item) => !('agreedUnitPrice' in item))).toBe(true);
    expect(items[0]).toMatchObject({ lineDescription: 'Painted on request', baseLineId: WIDGET_LINE });
    expect(body['separators']).toEqual([
      { title: 'Fixings', groupKey: GROUP, lineIndex: 0 },
      { title: 'Spares', groupKey: null, lineIndex: 0 },
    ]);
  });

  it('a group added beside the base’s groups never takes a key already on the form', async () => {
    getSpy.mockImplementation((path: string) => {
      if (path === DRAFT) return Promise.resolve({ data: draft({ groups: [{ key: 'group-1', name: 'Fasteners' }], lines: (draft()['lines'] as Array<Record<string, unknown>>).map((line) => ({ ...line, groupKey: line['groupKey'] === null ? null : 'group-1' })), separators: [] }) });
      if (path === '/api/v1/admin/quote-requests/create-defaults') return Promise.resolve({ data: { validityDays: 30 } });
      if (/\/sales-channels$/.test(path)) {
        return Promise.resolve({ data: { organizationId: ORGANIZATION_ID, assignedSalesChannelIds: [PLN_CHANNEL], options: [{ id: PLN_CHANNEL, code: 'wholesale', name: { 'en-US': 'Wholesale' }, active: true, systemDefault: false, defaultCurrency: 'PLN' }] } });
      }
      return partyCandidatesAnswer(path, [CUSTOMER]) ?? Promise.resolve({ data: [] });
    });
    await opened();
    await userEvent.click(screen.getByRole('button', { name: quote('lineGroups.addGroup') }));
    const names = screen.getAllByRole('textbox', { name: quote('lineGroups.groupName') });
    await userEvent.type(names.at(-1)!, 'Extras');
    const body = await saved();
    const keys = (body['groups'] as Array<{ key: string }>).map((group) => group.key);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe('group-1');
  });
});

describe('RfqCreatePage — a carried line reads like a line on Overview and Modify (208 §2a)', () => {
  const WIDGET_BLUE = '00000000-0000-4000-8000-00000000e002';
  const BLUE_LINE = '00000000-0000-4000-8000-00000000b103';

  /** Two variants of one product, so every name that carries the product must differ by the variant. */
  function twoVariants(): void {
    const base = draft();
    const [red] = base['lines'] as Array<Record<string, unknown>>;
    getSpy.mockImplementation((path: string) => {
      if (path === DRAFT) {
        return Promise.resolve({
          data: {
            ...base,
            separators: [],
            lines: [
              red,
              { ...red, baseLineId: BLUE_LINE, variantId: WIDGET_BLUE, variantLabel: 'Blue', lineNote: null, packagingUnitName: null, packagingUnitBaseQuantity: null, lineDescription: null },
            ],
          },
        });
      }
      if (path === '/api/v1/admin/quote-requests/create-defaults') return Promise.resolve({ data: { validityDays: 30 } });
      if (/\/api\/v1\/admin\/organizations\/[^/]+\/sales-channels$/.test(path)) {
        return Promise.resolve({
          data: {
            organizationId: ORGANIZATION_ID,
            assignedSalesChannelIds: [PLN_CHANNEL],
            options: [{ id: PLN_CHANNEL, code: 'wholesale', name: { 'en-US': 'Wholesale' }, active: true, systemDefault: false, defaultCurrency: 'PLN' }],
          },
        });
      }
      return partyCandidatesAnswer(path, [CUSTOMER]) ?? Promise.resolve({ data: [] });
    });
    const entry = { exists: true, sku: 'W-1', thumbnailUrl: null, values: {}, kindValue: null };
    postSpy.mockImplementation((path: string, body?: unknown) => {
      if (path === '/api/v1/admin/price-books/resolve') return Promise.resolve(answerEveryLine(body as ResolveBody, () => '99.00'));
      if (path === LINE_CATALOG) {
        return Promise.resolve({
          data: { columns: [], kind: null, entries: { [`${WIDGET}:${WIDGET_RED}`]: entry, [`${WIDGET}:${WIDGET_BLUE}`]: entry } },
        });
      }
      return Promise.resolve({ data: {} });
    });
  }

  it('shows the variant beside the name, the note labelled as the customer’s, and names every control by the variant too', async () => {
    twoVariants();
    await opened();
    // The base's order: Red first, then Blue.
    const red = document.querySelectorAll('[data-line-name]')[0]!.closest('tr') as HTMLElement;
    // The variant beside the product name, as Overview and Modify show it; not among the facts below.
    const nameOf = (row: HTMLElement): HTMLElement => row.querySelector('[data-line-name]') as HTMLElement;
    expect(nameOf(red)).toHaveTextContent('Widget (Red)');
    expect(red.querySelector('[data-carried-facts]') ?? document.createElement('div')).not.toHaveTextContent('(Red)');
    // The customer's note, labelled as theirs (the read view's `LineTexts`); packaging stays as it was.
    expect(within(red).getByText('Deliver in May', { exact: false }).closest('[data-line-note]')).toHaveTextContent(
      `${quote('quoteLines.description.customerNoteLabel')}: Deliver in May`,
    );
    expect(red.querySelector('[data-carried-facts]')).toHaveTextContent(quote('base.create.packaging', { name: 'Box', quantity: 12 }));
    // Every accessible name that carries the product carries the variant, so the two lines differ.
    for (const variant of ['Red', 'Blue']) {
      const name = `Widget (${variant})`;
      await waitFor(() => expect(screen.getByRole('link', { name: quote('quoteLines.identity.openProduct', { name }) })).toBeInTheDocument());
      expect(screen.getByRole('textbox', { name: `${core('rfqCreate.field.quantity')} ${name}` })).toBeInTheDocument();
      expect(screen.getByRole('spinbutton', { name: `${core('rfqCreate.field.agreedUnitPrice')} ${name}` })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: quote('quoteLines.line.descriptionOf', { name }) })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: quote('lineGroups.announce.handle', { name }) })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: quote('lineGroups.moveLine', { name }) })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: quote('quoteLines.line.remove', { name }) })).toBeInTheDocument();
    }
  });
});
