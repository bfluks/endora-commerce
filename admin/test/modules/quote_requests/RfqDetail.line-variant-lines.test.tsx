import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BUNDLE, RFQ_ID, renderRfqDetail, rfqPayloadWithLines } from './rfq-reference-fixtures';

const getSpy = vi.fn();
const postSpy = vi.fn();
const putSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: (...args: unknown[]) => postSpy(...args),
      put: (...args: unknown[]) => putSpy(...args),
      patch: vi.fn(),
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
 * Issue #3558 on spec 208's *Overview* (`QuoteLinesReadTable`) — a line of a product sold in
 * variants that names none is marked on its line, and who may handle the quote sets its variant from
 * there; a reader holding `rfqs:read` alone sees the mark and no action. Once set, the line, its line
 * catalogue entry and its name follow the re-read quote. Issue #3309 — under the totals, whose VAT
 * they are.
 */

const REPO_ROOT = resolve(process.cwd(), '..');
const QR_EN = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/modules/quote_requests/i18n/en.json'), 'utf8')) as Record<string, string>;
const BUNDLES = { ...BUNDLE, quote_requests: QR_EN };

const L1 = '00000000-0000-4000-8000-000000355801';
const P1 = '00000000-0000-4000-8000-000000355802';
const V1 = '00000000-0000-4000-8000-000000355803';
const PAYER = '00000000-0000-4000-8000-000000355804';

let variantSet = false;

function quote(): Record<string, unknown> {
  const base = rfqPayloadWithLines([{ id: L1, productId: P1, productName: 'Desk chair', quantity: 2 }]);
  return {
    ...base,
    status: 'Pending',
    taxRate: 0.23,
    version: variantSet ? 4 : 3,
    items: (base['items'] as Array<Record<string, unknown>>).map((item) => ({
      ...item,
      agreedUnitPrice: 10,
      variantId: variantSet ? V1 : null,
      variantLabel: variantSet ? 'Black' : null,
      needsVariant: !variantSet,
    })),
  };
}

function lineCatalogAnswer(): { data: unknown } {
  const key = variantSet ? `${P1}:${V1}` : `${P1}:-`;
  return {
    data: {
      columns: [],
      kind: null,
      entries: { [key]: { exists: true, sku: variantSet ? 'CHR-BLK' : 'CHR', thumbnailUrl: null, values: {}, kindValue: null } },
    },
  };
}

beforeEach(() => {
  variantSet = false;
  getSpy.mockReset();
  postSpy.mockReset();
  putSpy.mockReset();
  postSpy.mockResolvedValue({ data: {} });
  putSpy.mockImplementation(() => {
    variantSet = true;
    return Promise.resolve({ data: {} });
  });
  getSpy.mockImplementation((url: string) => {
    if (url === `/api/v1/admin/quote-requests/${RFQ_ID}`) return Promise.resolve({ data: quote() });
    if (url === `/api/v1/admin/quote-requests/${RFQ_ID}/line-catalog`) return Promise.resolve(lineCatalogAnswer());
    if (url === `/api/v1/admin/quote-requests/${RFQ_ID}/items/${L1}/variants`) {
      return Promise.resolve({ data: [{ id: V1, label: 'Black', sku: 'CHR-BLK' }] });
    }
    return Promise.resolve({ data: {} });
  });
});

describe('RfqDetail Overview — a line that needs its variant (spec 208 read table)', () => {
  it('marks the line and offers Set variant on it to who may handle the quote; the variant set, the line and its entry follow', async () => {
    renderRfqDetail(RfqDetail, 'en', BUNDLES, { permissions: ['rfqs:handle'] });
    const row = await screen.findByRole('row', { name: /Desk chair/ });
    expect(within(row).getByText(QR_EN['lineVariant.missing']!)).toBeInTheDocument();
    const set = within(row).getByRole('button', { name: QR_EN['lineVariant.setFor']!.replace('{product}', 'Desk chair') });
    await userEvent.click(set);
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Variant' }), V1);
    await userEvent.click(screen.getByRole('button', { name: 'Save variant' }));
    await waitFor(() => expect(putSpy).toHaveBeenCalled());
    // The re-read quote: the line names its variant, and the line catalogue is asked for it.
    const updated = await screen.findByRole('row', { name: /Desk chair/ });
    await waitFor(() => expect(within(updated).getByText(/Black/)).toBeInTheDocument());
    expect(within(updated).queryByText(QR_EN['lineVariant.missing']!)).toBeNull();
    await waitFor(() => expect(within(updated).getByText('CHR-BLK')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: QR_EN['lineVariant.set']! })).toBeNull();
  });

  // Defect: *Modify* started again before the re-read answered, so its draft kept the line without a
  // variant and showed the bare product's code, picture and attributes.
  it('starts Modify again from the re-read quote, so its line shows the variant’s catalogue entry', async () => {
    const answer = getSpy.getMockImplementation()!;
    let releaseReread = (): void => undefined;
    getSpy.mockImplementation((url: string) => {
      if (variantSet && url === `/api/v1/admin/quote-requests/${RFQ_ID}`) {
        return new Promise((done) => {
          releaseReread = (): void => done({ data: quote() });
        });
      }
      return answer(url);
    });
    // The entry of a line as the draft names it: the bare product's, or the variant's.
    postSpy.mockImplementation((url: string, body: { lines?: Array<{ productId: string; variantId?: string | null }> }) => {
      if (url !== '/api/v1/admin/quote-requests/line-catalog') return Promise.resolve({ data: {} });
      const entries = Object.fromEntries(
        (body.lines ?? []).map((l) => [
          `${l.productId}:${l.variantId ?? '-'}`,
          { exists: true, sku: l.variantId ? 'CHR-BLK' : 'CHR', thumbnailUrl: null, values: {}, kindValue: null },
        ]),
      );
      return Promise.resolve({ data: { columns: [], kind: null, entries } });
    });
    renderRfqDetail(RfqDetail, 'en', BUNDLES, { permissions: ['rfqs:handle'] });
    await userEvent.click(await screen.findByRole('tab', { name: /rfq\.detail\.tabs\.modify/ }));
    await screen.findByRole('row', { name: 'Desk chair' });
    await userEvent.click(screen.getByRole('tab', { name: /rfq\.detail\.tabs\.overview/ }));
    await userEvent.click(await screen.findByRole('button', { name: QR_EN['lineVariant.setFor']!.replace('{product}', 'Desk chair') }));
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Variant' }), V1);
    await userEvent.click(screen.getByRole('button', { name: 'Save variant' }));
    await waitFor(() => expect(getSpy.mock.calls.filter(([url]) => url === `/api/v1/admin/quote-requests/${RFQ_ID}`).length).toBeGreaterThan(1));
    // The re-read answers only after the screen has settled.
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
      releaseReread();
    });

    await userEvent.click(screen.getByRole('tab', { name: /rfq\.detail\.tabs\.modify/ }));
    const line = await screen.findByRole('row', { name: 'Desk chair (Black)' });
    expect(await within(line).findByText('CHR-BLK')).toBeInTheDocument();
    expect(within(line).queryByText('CHR')).toBeNull();
  });

  it('marks the line but offers no action to a reader holding rfqs:read alone', async () => {
    renderRfqDetail(RfqDetail, 'en', BUNDLES, { permissions: ['rfqs:read'] });
    const row = await screen.findByRole('row', { name: /Desk chair/ });
    expect(within(row).getByText(QR_EN['lineVariant.missing']!)).toBeInTheDocument();
    expect(within(row).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: /lineVariant|Set variant/ })).toBeNull();
  });
});

describe('RfqDetail Overview — whose VAT the totals are (issue #3309, spec 208 read table)', () => {
  it('says the VAT may change with the billing address when the buyer pays', async () => {
    renderRfqDetail(RfqDetail, 'en', BUNDLES, { permissions: ['rfqs:handle'] });
    await screen.findByRole('row', { name: /Desk chair/ });
    expect(screen.getByText(QR_EN['detail.vatMayChange']!)).toBeInTheDocument();
  });

  it('says the VAT is the payer’s when another organization pays a quote not shared yet', async () => {
    getSpy.mockImplementation((url: string) => {
      if (url === `/api/v1/admin/quote-requests/${RFQ_ID}`) {
        const base = quote();
        return Promise.resolve({
          data: {
            ...base,
            sharedWithCustomer: false,
            parties: {
              payer: { organizationId: PAYER, name: 'Head office', taxId: null, address: null, kind: 'linked', deleted: false },
              branch: { organizationId: base['organizationId'], name: 'Branch', taxId: null, address: null, deleted: false },
              contact: {
                customerAccountId: base['customerAccountId'],
                name: 'Ann',
                email: 'ann@example.test',
                organizationId: base['organizationId'],
                role: 'branch',
                status: 'active',
              },
              payerFixedAt: null,
            },
          },
        });
      }
      if (url === `/api/v1/admin/quote-requests/${RFQ_ID}/line-catalog`) return Promise.resolve(lineCatalogAnswer());
      return Promise.resolve({ data: {} });
    });
    renderRfqDetail(RfqDetail, 'en', BUNDLES, { permissions: ['rfqs:handle'] });
    await screen.findByRole('row', { name: /Desk chair/ });
    expect(await screen.findByText(QR_EN['detail.vatOfPayer']!)).toBeInTheDocument();
  });
});
