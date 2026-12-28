import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BUNDLE, RFQ_ID, renderRfqDetail, rfqPayloadWithLines } from './rfq-reference-fixtures';

const getSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
  return {
    ...actual,
    apiClient: { get: (...args: unknown[]) => getSpy(...args), post: vi.fn(() => Promise.resolve({ data: {} })), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  };
});

vi.mock('@endora-commerce/admin-kit/components', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/components')>('@endora-commerce/admin-kit/components');
  return { ...actual, CustomFieldValuesPanel: () => null, ProductPicker: () => null };
});

const { RfqDetail } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqDetail');

/**
 * Spec 208's quote line tables with master's VAT per rate (issue #3166): the *Overview* read table
 * prints one VAT row per rate, with its rate, and the net alone when the VAT is not known; its group
 * summaries and *Modify*'s count each line at its own rate. The host's `core` keys stay passthrough
 * except the totals' labels, given here with their rate so a row can be told by it.
 */

const REPO_ROOT = resolve(process.cwd(), '..');
const QR_EN = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/modules/quote_requests/i18n/en.json'), 'utf8')) as Record<string, string>;
const LABELS = {
  'rfq.detail.netLabel': 'Net',
  'rfq.detail.taxLabel': 'VAT {rate}%',
  'rfq.detail.grossLabel': 'Gross',
  'rfq.detail.totalLabel': 'Total',
};
const BUNDLES = { ...BUNDLE, core: { ...(BUNDLE as { core?: Record<string, string> }).core, ...LABELS }, quote_requests: QR_EN };

const HALL = '00000000-0000-4000-8000-000000208001';
const L1 = '00000000-0000-4000-8000-000000208101';
const L2 = '00000000-0000-4000-8000-000000208102';
const L3 = '00000000-0000-4000-8000-000000208103';

/** Bolt (2 × 10) and Nut (4 × 5) in *Hall*, Washer (10 × 1) ungrouped: net 50.00. */
function payload(status: string, extra: Record<string, unknown>, rates: Record<string, number> = {}): Record<string, unknown> {
  const base = rfqPayloadWithLines([
    { id: L1, productId: '00000000-0000-4000-8000-000000208201', productName: 'Bolt', quantity: 2 },
    { id: L2, productId: '00000000-0000-4000-8000-000000208202', productName: 'Nut', quantity: 4 },
    { id: L3, productId: '00000000-0000-4000-8000-000000208203', productName: 'Washer', quantity: 10 },
  ]);
  const prices: Record<string, number> = { [L1]: 10, [L2]: 5, [L3]: 1 };
  return {
    ...base,
    status,
    itemGroups: [{ id: HALL, name: 'Hall', position: 0 }],
    items: (base['items'] as Array<Record<string, unknown>>).map((item, index) => ({
      ...item,
      agreedUnitPrice: prices[item['id'] as string],
      desiredUnitPrice: null,
      customerProposedUnitPrice: null,
      groupId: item['id'] === L3 ? null : HALL,
      position: index,
      ...(rates[item['id'] as string] !== undefined ? { taxRate: rates[item['id'] as string] } : {}),
    })),
    ...extra,
  };
}

beforeEach(() => getSpy.mockReset());

async function openOverview(body: Record<string, unknown>): Promise<HTMLTableElement> {
  getSpy.mockImplementation((url: string) => {
    if (url === `/api/v1/admin/quote-requests/${RFQ_ID}`) return Promise.resolve({ data: body });
    if (typeof url === 'string' && url.endsWith('/line-catalog')) return Promise.resolve({ data: { columns: [], kind: null, entries: {} } });
    return Promise.resolve({ data: {} });
  });
  renderRfqDetail(RfqDetail, 'en', BUNDLES);
  return (await screen.findByText('Washer')).closest('table') as HTMLTableElement;
}

/** The totals' rows as label → amount, the label being the row's header cell. */
function totals(table: HTMLTableElement): Array<[string, string]> {
  return Array.from(table.querySelectorAll('tfoot tr')).map((row) => {
    const label = row.querySelector('th')!.textContent!.trim();
    const cells = row.querySelectorAll('td');
    return [label.replace(/\s*\d[\d.,\s]*PLN$/, ''), cells[cells.length - 1]!.textContent!.trim()];
  });
}

describe('Overview — the 208 read table with the VAT per rate', () => {
  it('two rates: one VAT row each, labelled with its rate, then the gross', async () => {
    const table = await openOverview(payload('Completed', { taxRate: 0, taxRateStatus: 'mixed' }, { [L1]: 0.23, [L2]: 0.08, [L3]: 0.08 }));
    expect(totals(table)).toEqual([
      ['Net', '50.00 PLN'],
      ['VAT 8%', '2.40 PLN'],
      ['VAT 23%', '4.60 PLN'],
      ['Gross', '57.00 PLN'],
    ]);
    // The group's summary counts its lines at their own rates: 20 at 23 % and 20 at 8 %.
    expect(table.querySelector('[data-section-summary]')).toHaveTextContent('VAT 6.20 PLN');
  });

  it('one rate on an open quote: one VAT row', async () => {
    const table = await openOverview(payload('Pending', { taxRate: 0.23 }));
    expect(totals(table)).toEqual([
      ['Net', '50.00 PLN'],
      ['VAT 23%', '11.50 PLN'],
      ['Gross', '61.50 PLN'],
    ]);
  });

  it('VAT not known: the net alone, labelled as the net, and no VAT in the group summary', async () => {
    const table = await openOverview(payload('Completed', { taxRate: 0, taxRateStatus: 'unknown' }));
    expect(totals(table)).toEqual([['Net', '50.00 PLN']]);
    const summary = table.querySelector('[data-section-summary]') as HTMLElement;
    expect(summary).toHaveTextContent('Net 40.00 PLN');
    expect(summary).not.toHaveTextContent('VAT');
    expect(summary).not.toHaveTextContent('Gross');
  });
});

describe('Modify — the 208 editor’s group summaries at each line’s own rate', () => {
  it('a mixed quote: the group counts each line at its rate, the ungrouped line at its own', async () => {
    getSpy.mockImplementation((url: string) => {
      if (url === `/api/v1/admin/quote-requests/${RFQ_ID}`) {
        return Promise.resolve({ data: payload('Pending', { taxRate: 0, taxRateStatus: 'mixed' }, { [L1]: 0.23, [L2]: 0.08, [L3]: 0.05 }) });
      }
      if (typeof url === 'string' && url.endsWith('/line-catalog')) return Promise.resolve({ data: { columns: [], kind: null, entries: {} } });
      return Promise.resolve({ data: {} });
    });
    renderRfqDetail(RfqDetail, 'en', BUNDLES);
    await userEvent.click(await screen.findByRole('tab', { name: /rfq\.detail\.tabs\.modify/ }));
    await screen.findByRole('button', { name: 'Add group' });
    expect(screen.getByRole('rowgroup', { name: 'Hall' })).toHaveTextContent('VAT 6.20 PLN');
    expect(screen.getByRole('rowgroup', { name: 'Hall' })).toHaveTextContent('Gross 46.20 PLN');
    // Washer: 10.00 net at 5 %.
    const ungrouped = screen.getByRole('rowgroup', { name: QR_EN['lineGroups.ungrouped']! });
    expect(within(ungrouped).getByText(/1 item/)).toHaveTextContent('VAT 0.50 PLN');
  });
});
