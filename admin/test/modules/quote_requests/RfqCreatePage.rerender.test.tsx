import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { renderWithI18n } from '../../helpers/render-with-i18n';
import { partyCandidatesAnswer } from '../../helpers/party-candidates';
import { adminSession, modulePresence, withSession } from '../../helpers/render-with-session';
import { answerEveryLine, type ResolveBody } from './price-resolve-answer';

/**
 * Issue #3700 (`specs/208-quote-line-editing/` contracts/admin-ui.md §2a) — on the create screen a
 * keystroke in a line's quantity, agreed price or description redraws that line's row alone — its
 * cells, its drag handle and its menu — and one in a separator's title or in the header note redraws
 * no line. The price asked again after a quantity, and its answer, reach that line alone too.
 *
 * Counted: each row's fields (quantity, price, description, separator title) by their id, and each
 * line's handle and menu through the editor labels composed while its row is drawn.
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

/** A row's field renders, by the row's key (`base-<line>` or `base-separator-<n>`). */
const fieldRenders = new Map<string, number>();
vi.mock('@endora-commerce/admin-kit/ui', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/ui')>('@endora-commerce/admin-kit/ui');
  const { createElement } = await import('react');
  const counted = <P extends { id?: string }>(field: (props: P) => unknown) =>
    function CountedField(props: P) {
      const key = /-(base-(?:separator-\d+|[0-9a-f-]{36}))-(?:qty|price|description|title)$/.exec(props.id ?? '')?.[1];
      if (key) fieldRenders.set(key, (fieldRenders.get(key) ?? 0) + 1);
      return createElement(field as never, props as never);
    };
  return { ...actual, Input: counted(actual.Input as never), Textarea: counted(actual.Textarea as never) };
});

/** Each line's handle and menu renders, by the line's name. */
const handleRenders = new Map<string, number>();
const menuRenders = new Map<string, number>();
vi.mock('../../../../packages/modules/quote_requests/src/admin/line-groups', async () => {
  const actual = await vi.importActual<typeof import('../../../../packages/modules/quote_requests/src/admin/line-groups')>(
    '../../../../packages/modules/quote_requests/src/admin/line-groups',
  );
  const { useMemo } = await import('react');
  const count = (map: Map<string, number>, name: string): void => {
    map.set(name, (map.get(name) ?? 0) + 1);
  };
  return {
    ...actual,
    useQuoteLineGroupLabels: () => {
      const labels = actual.useQuoteLineGroupLabels();
      return useMemo(
        () => ({
          ...labels,
          moveLine: (context: { name: string }) => {
            count(menuRenders, context.name);
            return labels.moveLine!(context);
          },
          reorder: {
            ...labels.reorder,
            itemHandle: (context: { name: string }) => {
              count(handleRenders, context.name);
              return labels.reorder.itemHandle(context);
            },
          },
        }),
        [labels],
      );
    },
  };
});

const { RfqCreatePage } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqCreatePage');

function bundle(module: string): Record<string, string> {
  return JSON.parse(readFileSync(resolve(process.cwd(), `../packages/modules/${module}/i18n/en.json`), 'utf8')) as Record<string, string>;
}
const CORE_EN = bundle('_i18n');
const QUOTE_EN = bundle('quote_requests');

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BASE_ID = uuid(0xaa);
const ORGANIZATION_ID = uuid(0xa1);
const CHANNEL = uuid(0xcc1);
const DRAFT = `/api/v1/admin/quote-requests/${BASE_ID}/derivation-draft`;
const COUNT = 12;
const CUSTOMER = {
  id: uuid(0xc0001),
  email: 'jan@acme.test',
  firstName: 'Jan',
  lastName: 'Kowalski',
  organizationId: ORGANIZATION_ID,
  organizationName: 'Acme',
};
const lineId = (i: number): string => uuid(20000 + i);
const name = (i: number): string => `Item ${i}`;

/** Half the lines in a group (a separator before its third line), half ungrouped (one separator). */
function draft(): Record<string, unknown> {
  return {
    baseQuote: { id: BASE_ID, businessId: 'QR-000007', status: 'Pending' },
    organizationId: ORGANIZATION_ID,
    customerAccountId: CUSTOMER.id,
    payerOrganizationId: ORGANIZATION_ID,
    salesChannelId: CHANNEL,
    currency: 'PLN',
    headerNote: null,
    customFieldValues: {},
    groups: [{ key: 'base-group-1', name: 'Hall' }],
    lines: Array.from({ length: COUNT }, (_, i) => ({
      baseLineId: lineId(i),
      productId: uuid(30000 + i),
      productName: name(i),
      variantId: null,
      variantLabel: null,
      packagingUnitName: null,
      packagingUnitBaseQuantity: null,
      quantity: i + 1,
      // Line 3 has no copied price: it is asked for on opening, and again after its quantity changes.
      agreedUnitPrice: i === 3 ? null : 5,
      lineNote: null,
      lineDescription: null,
      groupKey: i < COUNT / 2 ? 'base-group-1' : null,
    })),
    separators: [
      { title: 'Fixings', groupKey: 'base-group-1', lineIndex: 2 },
      { title: 'Spares', groupKey: null, lineIndex: 1 },
    ],
    leftOutLines: [],
    baseQuoteOnShareDefault: null,
  };
}

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
  fieldRenders.clear();
  handleRenders.clear();
  menuRenders.clear();
  getSpy.mockImplementation((path: string) => {
    if (path === DRAFT) return Promise.resolve({ data: draft() });
    if (path === '/api/v1/admin/quote-requests/create-defaults') return Promise.resolve({ data: { validityDays: 30 } });
    if (/\/api\/v1\/admin\/organizations\/[^/]+\/sales-channels$/.test(path)) {
      return Promise.resolve({
        data: {
          organizationId: ORGANIZATION_ID,
          assignedSalesChannelIds: [CHANNEL],
          options: [{ id: CHANNEL, code: 'wholesale', name: { 'en-US': 'Wholesale' }, active: true, systemDefault: false, defaultCurrency: 'PLN' }],
        },
      });
    }
    const parties = partyCandidatesAnswer(path, [CUSTOMER]);
    if (parties) return parties;
    return Promise.resolve({ data: [] });
  });
  postSpy.mockImplementation((path: string, body?: unknown) => {
    if (path === '/api/v1/admin/price-books/resolve') return Promise.resolve(answerEveryLine(body as ResolveBody, () => '7.00'));
    if (path === '/api/v1/admin/quote-requests/line-catalog') return Promise.resolve({ data: { columns: [], kind: null, entries: {} } });
    if (path === '/api/v1/admin/quote-requests/accessory-suggestions') return Promise.resolve({ data: { suggestions: [] } });
    return Promise.resolve({ data: {} });
  });
});

const field = (i: number, suffix: 'qty' | 'price' | 'description'): HTMLInputElement =>
  document.querySelector(`[id$="-base-${lineId(i)}-${suffix}"]`) as HTMLInputElement;

async function opened(): Promise<void> {
  renderWithI18n(
    withSession(
      <MemoryRouter initialEntries={[`/quote-requests/new?baseQuoteId=${BASE_ID}`]}>
        <RfqCreatePage />
      </MemoryRouter>,
      { session: adminSession({ permissions: ['*'] }), presence: modulePresence({ present: ['quote_requests'] }) },
    ),
    { core: CORE_EN, quote_requests: QUOTE_EN },
  );
  await waitFor(() => expect(document.querySelectorAll('[id*="-base-"][id$="-qty"]')).toHaveLength(COUNT));
  // Let whatever the opening still settles land first: line 3's price asked on opening, the channel,
  // the catalogue and the defaults.
  await waitFor(() => expect(field(3, 'price')).toHaveValue('7.00'));
  await new Promise((r) => setTimeout(r, 100));
  fieldRenders.clear();
  handleRenders.clear();
  menuRenders.clear();
}

/** The rows (by key) and the lines' handles or menus (by name) drawn since the last clear, other than line `except`. */
function othersDrawn(except: number | null): { rows: string[]; moveControls: string[] } {
  const ownKey = except === null ? null : `base-${lineId(except)}`;
  const ownName = except === null ? null : name(except);
  return {
    rows: [...fieldRenders.keys()].filter((key) => key !== ownKey),
    moveControls: [...new Set([...handleRenders.keys(), ...menuRenders.keys()])].filter((n) => n !== ownName),
  };
}

function ownDrawn(i: number): boolean {
  return (fieldRenders.get(`base-${lineId(i)}`) ?? 0) > 0 && (handleRenders.get(name(i)) ?? 0) > 0 && (menuRenders.get(name(i)) ?? 0) > 0;
}

describe('RfqCreatePage — a keystroke redraws its own row alone (issue #3700)', () => {
  it('a line’s quantity, with the price asked again and answered: that line alone', async () => {
    await opened();
    const asked = (): number => postSpy.mock.calls.filter(([path]) => path === '/api/v1/admin/price-books/resolve').length;
    const askedBefore = asked();
    fieldRenders.clear();
    handleRenders.clear();
    menuRenders.clear();
    const quantity = field(3, 'qty');
    await userEvent.type(quantity, '0');
    expect(quantity).toHaveValue('40');
    await waitFor(() => expect(asked()).toBeGreaterThan(askedBefore));
    await new Promise((r) => setTimeout(r, 50));
    expect(ownDrawn(3)).toBe(true);
    expect(othersDrawn(3)).toEqual({ rows: [], moveControls: [] });
  });

  it('a line’s agreed price: that line alone', async () => {
    await opened();
    const price = field(8, 'price');
    await userEvent.type(price, '1');
    expect(price).toHaveValue('51');
    expect(ownDrawn(8)).toBe(true);
    expect(othersDrawn(8)).toEqual({ rows: [], moveControls: [] });
  });

  it('a line’s description: that line alone', async () => {
    await opened();
    const description = field(5, 'description');
    await userEvent.type(description, 'Mat');
    expect(description).toHaveValue('Mat');
    expect(ownDrawn(5)).toBe(true);
    expect(othersDrawn(5)).toEqual({ rows: [], moveControls: [] });
  });

  it('a separator’s title: that separator alone, no line', async () => {
    await opened();
    const title = screen.getByDisplayValue('Fixings');
    await userEvent.type(title, 's');
    expect(title).toHaveValue('Fixingss');
    const { rows, moveControls } = othersDrawn(null);
    expect(rows.every((key) => key.startsWith('base-separator-'))).toBe(true);
    expect(rows).toHaveLength(1);
    expect(moveControls).toEqual([]);
  });

  it('the header note: no row', async () => {
    await opened();
    const note = document.getElementById('headerNote') as HTMLTextAreaElement;
    await userEvent.type(note, 'Rabat');
    expect(note).toHaveValue('Rabat');
    expect(othersDrawn(null)).toEqual({ rows: [], moveControls: [] });
  });
});
