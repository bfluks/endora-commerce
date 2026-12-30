import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { BUNDLE, RFQ_ID, renderRfqDetail, rfqPayloadWithLines } from './rfq-reference-fixtures';

const getSpy = vi.fn();
const postSpy = vi.fn();
const patchSpy = vi.fn();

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
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/components')>('@endora-commerce/admin-kit/components');
  return { ...actual, CustomFieldValuesPanel: () => null, ProductPicker: () => null };
});

const { RfqDetail } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqDetail');

/**
 * Issue #3238 with spec 208 — a role holding `rfqs:read` alone opens the quote on *Overview* with
 * 208's read table: the line catalogue's `GET :id/line-catalog` (which answers either code) gives
 * its codes, attribute columns, description and separators. It is offered no write and no *Modify*,
 * and asks for nothing that needs `rfqs:handle` or `catalog:read` (no `POST line-catalog`, no
 * accessory suggestions, no product link). The control: a holder of `rfqs:handle` gets *Modify*.
 */

const REPO_ROOT = resolve(process.cwd(), '..');
const QR_EN = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/modules/quote_requests/i18n/en.json'), 'utf8')) as Record<string, string>;
const BUNDLES = { ...BUNDLE, quote_requests: QR_EN };

const L1 = '00000000-0000-4000-8000-000000208301';
const P1 = '00000000-0000-4000-8000-000000208401';

function quote(): Record<string, unknown> {
  const base = rfqPayloadWithLines([{ id: L1, productId: P1, productName: 'Brass lamp', quantity: 2 }]);
  return {
    ...base,
    status: 'Pending',
    taxRate: 0.23,
    items: (base['items'] as Array<Record<string, unknown>>).map((item) => ({
      ...item,
      agreedUnitPrice: 10,
      lineDescription: 'Polished by hand',
    })),
    separators: [{ id: '00000000-0000-4000-8000-000000208501', title: 'Lighting', groupId: null, lineIndex: 0, ordinal: 0 }],
  };
}

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
  patchSpy.mockReset();
  postSpy.mockResolvedValue({ data: {} });
  getSpy.mockImplementation((url: string) => {
    if (url === `/api/v1/admin/quote-requests/${RFQ_ID}`) return Promise.resolve({ data: quote() });
    if (url === `/api/v1/admin/quote-requests/${RFQ_ID}/line-catalog`) {
      return Promise.resolve({
        data: {
          columns: [{ key: 'finish', label: 'Finish' }],
          kind: null,
          entries: { [`${P1}:-`]: { exists: true, sku: 'LMP-01', thumbnailUrl: null, values: { finish: 'Brass' }, kindValue: null } },
        },
      });
    }
    return Promise.resolve({ data: {} });
  });
});

describe('Overview — a role with rfqs:read alone and the 208 read table', () => {
  it('reads the lines through the line catalogue GET and shows the 208 table, offering no write', async () => {
    renderRfqDetail(RfqDetail, 'en', BUNDLES, { permissions: ['rfqs:read'] });
    const table = (await screen.findByText('Brass lamp')).closest('table') as HTMLTableElement;
    // The catalogue's code and attribute column, the description and the separator band.
    expect(await within(table).findByText('LMP-01')).toBeInTheDocument();
    // Asserted once its answer is on screen: the read starts after the table's first render.
    expect(getSpy).toHaveBeenCalledWith(`/api/v1/admin/quote-requests/${RFQ_ID}/line-catalog`);
    expect(within(table).getByRole('columnheader', { name: 'Finish' })).toBeInTheDocument();
    expect(within(table).getByText('Brass')).toBeInTheDocument();
    expect(table).toHaveTextContent('Polished by hand');
    expect(table.querySelector('tr[data-separator]')).toHaveTextContent('Lighting');
    // No product link: that is `catalog:read`'s.
    expect(within(table).queryByRole('link')).toBeNull();
    // No Modify tab, no editor controls, no write.
    expect(screen.queryByRole('tab', { name: /rfq\.detail\.tabs\.modify/ })).toBeNull();
    expect(screen.queryByRole('button', { name: QR_EN['quoteLines.picker.addProducts']! })).toBeNull();
    expect(screen.queryByRole('button', { name: QR_EN['quoteLines.separator.add']! })).toBeNull();
    // Nothing that needs `rfqs:handle` or `catalog:read` is asked: no POST line catalogue, no accessory suggestions.
    expect(postSpy.mock.calls.map(([path]) => path)).not.toContain('/api/v1/admin/quote-requests/line-catalog');
    expect(postSpy.mock.calls.map(([path]) => path)).not.toContain('/api/v1/admin/quote-requests/accessory-suggestions');
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('control: rfqs:handle is offered the Modify tab on the same quote', async () => {
    renderRfqDetail(RfqDetail, 'en', BUNDLES, { permissions: ['rfqs:handle'] });
    await screen.findByText('Brass lamp');
    expect(screen.getByRole('tab', { name: /rfq\.detail\.tabs\.modify/ })).toBeInTheDocument();
  });
});
