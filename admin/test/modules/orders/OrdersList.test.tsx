import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { ADMIN_PREFERENCES_DEFAULTS } from '@endora-commerce/contracts';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { renderWithI18n, passthroughBundle } from '../../helpers/render-with-i18n';
import { adminSession, withSession } from '../../helpers/render-with-session';
import { shippedModuleBundle } from '../../helpers/core-bundle';
import { developerIdLabels } from '../../helpers/developer-ids';

const getSpy = vi.fn();
const postSpy = vi.fn();

// **Re-keyed by feature 091's Phase 4 batch 15, and this is the trap batch 14
// found by sweeping rather than by running.** The mock named `@/lib/api-client`
// while the subject was under `admin/src`; the subject is inside a module
// package now and resolves `@endora-commerce/admin-kit/lib`, of which
// `@/lib/api-client` is only a re-export shim — so the old spelling intercepts
// nothing and vitest reports that by making the mock **inert** rather than by
// failing. `tsc` cannot see it: both specifiers compile.
vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>(
    '@endora-commerce/admin-kit/lib',
  );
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


const { OrdersList } = await import('../../../../packages/modules/orders/src/admin/pages/OrdersList');

const BUNDLE = {
  ...passthroughBundle('core', [
    'orders.field.search',
    'orders.bulk.changeStatus',
    'orders.bulk.targetStatus',
    'orders.bulk.apply',
  ]),
  ...shippedModuleBundle('orders', 'en'),
};

function row(id: string, biz: string) {
  return {
    id,
    businessId: biz,
    customerName: 'Jan Kowalski',
    status: 'new',
    statusName: { en: 'New' },
    paymentStatus: 'awaiting_payment',
    organizationId: '00000000-0000-4000-8000-0000000000a1',
    organizationName: 'Acme',
    total: 99.5,
    currency: 'PLN',
    placedAt: '2026-05-22T12:00:00Z',
  };
}

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
  getSpy.mockImplementation((path: string) => {
    if (path.startsWith('/api/v1/admin/orders/statuses')) {
      return Promise.resolve({
        data: { statuses: [{ code: 'new', name: { en: 'New' } }, { code: 'pending', name: { en: 'Pending' } }] },
      });
    }
    if (path.startsWith('/api/v1/admin/orders/list-views')) return Promise.resolve({ data: [] });
    if (path.startsWith('/api/v1/admin/orders/custom-field-filters')) return Promise.resolve({ data: [] });
    return Promise.resolve({
      data: [row('o1', 'ORD-1'), row('o2', 'ORD-2')],
      pagination: { page: 1, pageSize: 20, total: 2 },
      counts: { new: 2 },
    });
  });
  postSpy.mockResolvedValue({ data: { changed: ['o1'], skipped: [] } });
});

/** `ownLayout`: the order list's layout stored in the admin's preferences, which are then loaded. */
function renderList(language: 'en' | 'pl' = 'en', ownLayout?: string[]): { container: HTMLElement } {
  const session = adminSession({ permissions: ['*'] });
  return renderWithI18n(
    withSession(
      <MemoryRouter>
        <OrdersList />
      </MemoryRouter>,
      // The kit pager reads the admin's remembered page size, inside the session (issue #1500).
      {
        session:
          ownLayout === undefined
            ? session
            : { ...session, preferences: { ...structuredClone(ADMIN_PREFERENCES_DEFAULTS), listLayouts: { orders: ownLayout } } },
      },
    ),
    BUNDLE,
    { language },
  );
}

describe('OrdersList (desktop)', () => {
  it('names the selection checkboxes in words, not developer ids (#1475)', async () => {
    const { container } = renderList();
    expect(await screen.findByRole('checkbox', { name: 'Select order ORD-2' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select all orders on this page' })).toBeInTheDocument();
    expect(developerIdLabels(container)).toEqual([]);
  });

  it('renders rows from the server with business IDs and customer names', async () => {
    renderList();
    await waitFor(() => expect(screen.getByText('#ORD-1')).toBeInTheDocument());
    expect(screen.getByText('#ORD-2')).toBeInTheDocument();
    expect(screen.getAllByText('Jan Kowalski').length).toBeGreaterThan(0);
  });

  it('sends the search term to the server (debounced)', async () => {
    renderList();
    await waitFor(() => expect(screen.getByText('#ORD-1')).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText('orders.field.search'), 'acme');
    await waitFor(() =>
      expect(getSpy.mock.calls.some(([p]) => typeof p === 'string' && p.includes('q=acme'))).toBe(true),
    );
  });

  it('selects rows and runs a bulk status change', async () => {
    renderList();
    const first = await screen.findByRole('checkbox', { name: 'Select order ORD-1' });
    await userEvent.click(first);
    // Bulk bar appears; open the dialog.
    await userEvent.click(screen.getByText('orders.bulk.changeStatus'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // Pick a target and apply.
    await userEvent.selectOptions(screen.getByLabelText('orders.bulk.targetStatus'), 'pending');
    await userEvent.click(screen.getByText('orders.bulk.apply'));
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith('/api/v1/admin/orders/bulk/status', {
        orderIds: ['o1'],
        toStatusCode: 'pending',
      }),
    );
  });

  // Issue #1809 — the status names are stored per language; a Polish admin read the English one.
  it("names each order's status in the admin's language", async () => {
    getSpy.mockImplementation((path: string) => {
      if (path.startsWith('/api/v1/admin/orders/statuses')) {
        return Promise.resolve({
          data: {
            statuses: [
              { code: 'new', name: { en: 'New', pl: 'Nowy' } },
              { code: 'pending', name: { en: 'Pending', pl: 'Oczekujące' } },
            ],
          },
        });
      }
      if (path.startsWith('/api/v1/admin/orders/list-views')) return Promise.resolve({ data: [] });
      if (path.startsWith('/api/v1/admin/orders/custom-field-filters')) return Promise.resolve({ data: [] });
      return Promise.resolve({
        data: [row('o1', 'ORD-1')],
        pagination: { page: 1, pageSize: 20, total: 1 },
        counts: { new: 1 },
      });
    });
    renderList('pl');
    await waitFor(() => expect(screen.getAllByText('Nowy').length).toBeGreaterThan(0));
    expect(screen.queryByText('New')).toBeNull();
  });

  // Spec 227 FR-002 — an upgrade changes no screen.
  it("with nothing stored, draws today's columns in today's order, between the selection and the row menu", async () => {
    renderList();
    await screen.findByText('#ORD-1');
    const headers = within(screen.getByRole('table')).getAllByRole('columnheader');
    expect(within(headers[0]!).getByRole('checkbox', { name: 'Select all orders on this page' })).toBeInTheDocument();
    expect(headers.slice(1).map((header) => header.textContent)).toEqual([
      'core.orders.column.order',
      'core.orders.column.placedAt',
      'core.orders.column.salesChannel',
      'core.orders.column.customer',
      'core.orders.column.org',
      'core.orders.column.status',
      'core.orders.column.payment',
      'core.orders.column.total',
      '',
    ]);
  });

  // Spec 227 FR-008 — row selection and the row menu are outside the layout.
  it('keeps row selection first and the row menu last in a reordered layout, and offers neither in the dialog', async () => {
    renderList('en', ['total', 'status', 'order']);
    await screen.findByText('#ORD-1');
    const headers = within(screen.getByRole('table')).getAllByRole('columnheader');
    expect(headers.map((header) => header.textContent)).toEqual([
      '',
      'core.orders.column.total',
      'core.orders.column.status',
      'core.orders.column.order',
      '',
    ]);
    for (const [index, number] of ['ORD-1', 'ORD-2'].entries()) {
      const cells = within(screen.getAllByRole('row')[index + 1]!).getAllByRole('cell');
      expect(within(cells[0]!).getByRole('checkbox', { name: `Select order ${number}` })).toBeInTheDocument();
      expect(within(cells.at(-1)!).getByRole('button', { name: `Actions for order ${number}` })).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole('button', { name: 'core.listLayout.button' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('checkbox').map((box) => box.closest('label')?.textContent?.trim())).toEqual([
      'core.orders.column.total',
      'core.orders.column.status',
      'core.orders.column.order',
      'core.orders.column.placedAt',
      'core.orders.column.salesChannel',
      'core.orders.column.customer',
      'core.orders.column.org',
      'core.orders.column.payment',
      'core.orders.column.paymentMethod',
      'core.orders.column.deliveryMethod',
      'core.orders.column.shipTo',
      'core.orders.column.billTo',
      'External reference',
    ]);
  });

  // Spec 227 FR-045 — each system's number, with its system.
  it('shows the external references of an order once the column is chosen, and nothing for an order without one', async () => {
    getSpy.mockImplementation((path: string) => {
      if (path.startsWith('/api/v1/admin/orders/statuses')) return Promise.resolve({ data: { statuses: [] } });
      if (path.startsWith('/api/v1/admin/orders/list-views')) return Promise.resolve({ data: [] });
      if (path.startsWith('/api/v1/admin/orders/custom-field-filters')) return Promise.resolve({ data: [] });
      return Promise.resolve({
        data: [
          {
            ...row('o1', 'ORD-1'),
            externalReferences: [
              { system: 'erp_connector', reference: 'ZS/1042' },
              { system: 'wms_connector', reference: 'WMS-7' },
            ],
          },
          { ...row('o2', 'ORD-2'), externalReferences: [] },
        ],
        pagination: { page: 1, pageSize: 20, total: 2 },
        counts: {},
      });
    });
    renderList('en', ['order', 'externalReference']);
    await screen.findByText('#ORD-1');
    const [first, second] = screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[2]!);
    expect(first!.textContent).toBe('erp_connectorZS/1042wms_connectorWMS-7');
    expect(within(first!).getAllByRole('listitem')).toHaveLength(2);
    expect(second!.textContent).toBe('—');
  });
});
