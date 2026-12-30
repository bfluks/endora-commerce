import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { installOffsetParentShim } from '../../helpers/layout-shim';
import { api } from './rfq-list-api';
import { CORE, OWN, chipName, lastListRequest, renderRfqList, row, stubListApi, view } from './rfq-list-fixtures';

/**
 * `specs/225-quote-decline-reasons/` T047 (FR-041; ui.md *List*) — the four closure filters behind
 * *More filters*: read from the address (a decline report link), sent, shown as chips that each
 * remove only their own filter, and offered whether or not the list of reasons holds anything.
 * Kept in a saved view: `RfqList.saved-views.test.tsx`.
 */

vi.mock('@endora-commerce/admin-kit/lib', async (importOriginal) =>
  (await import('./rfq-list-api')).mockKitLib(await importOriginal<object>()),
);

installOffsetParentShim();

const { RfqList } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqList');

type User = ReturnType<typeof userEvent.setup>;

const REASONS = [
  { id: 'a1', code: 'price_too_high', defaultName: 'Price too high', name: {}, label: 'Price too high', archivedAt: null, position: 10 },
  { id: 'a2', code: 'old_supplier', defaultName: 'Kept old supplier', name: {}, label: 'Kept old supplier', archivedAt: '2026-10-01T00:00:00Z', position: 20 },
];
const PLAIN_VIEW = view('22222222-2222-4222-8222-222222222222', 'Plain', { filters: { scope: 'all' } });

function serveReasons(reasons: readonly unknown[]): void {
  const served = api.get.getMockImplementation()!;
  api.get.mockImplementation(async (path: string) =>
    path.startsWith('/api/v1/admin/quote-requests/decline-reasons') ? { data: reasons } : served(path),
  );
}

beforeEach(() => {
  stubListApi({ rows: [row(3, { status: 'Canceled' })], views: [PLAIN_VIEW] });
  serveReasons(REASONS);
});

const renderList = (path?: string): Promise<User> =>
  renderRfqList(RfqList, { ...(path ? { path } : {}), firstRow: 'RFQ-3', firstView: PLAIN_VIEW.name });

async function openMoreFilters(user: User): Promise<void> {
  await user.click(screen.getByRole('button', { name: new RegExp(`^${CORE['common.listToolbar.moreFilters']!}`) }));
}
const select = (labelKey: string): HTMLSelectElement => screen.getByRole('combobox', { name: OWN[labelKey]! }) as HTMLSelectElement;

const REPORT_LINK =
  '/quote-requests?scope=all&status=Canceled&sharing=shared&closedFrom=2026-03-01&closedTo=2026-03-07&declineReason=old_supplier&closedBy=customer';

describe('RfqList — closure filters (specs/225-quote-decline-reasons/, FR-041)', () => {
  it('opens a report link with every filter it carries, sent and shown by name, never by code', async () => {
    await renderList(REPORT_LINK);
    const sent = lastListRequest();
    expect(Object.fromEntries(['assignmentScope', 'status', 'sharing', 'closedFrom', 'closedTo', 'declineReason', 'closedBy'].map((k) => [k, sent.get(k)]))).toEqual({
      assignmentScope: 'all',
      status: 'Canceled',
      sharing: 'shared',
      closedFrom: '2026-03-01',
      closedTo: '2026-03-07',
      declineReason: 'old_supplier',
      closedBy: 'customer',
    });
    expect(
      await screen.findByRole('button', { name: chipName(`${OWN['list.filter.declineReason']}: Kept old supplier (archived)`) }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: chipName(`${OWN['list.filter.closedBy']}: ${OWN['list.filter.closedBy.customer']}`) })).toBeInTheDocument();
    expect(screen.queryByText(/old_supplier/)).toBeNull();
  });

  it('removes only the filter of the chip pressed', async () => {
    const user = await renderList(REPORT_LINK);
    await user.click(screen.getByRole('button', { name: chipName(`${OWN['list.filter.closedBy']}: ${OWN['list.filter.closedBy.customer']}`) }));
    await waitFor(() => expect(lastListRequest().has('closedBy')).toBe(false));
    expect(lastListRequest().get('declineReason')).toBe('old_supplier');

    await user.click(await screen.findByRole('button', { name: chipName(`${OWN['list.filter.declineReason']}: Kept old supplier (archived)`) }));
    await waitFor(() => expect(lastListRequest().has('declineReason')).toBe(false));
    const fromChip = screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.includes(OWN['list.filter.closedFrom']!));
    await user.click(fromChip!);
    await waitFor(() => expect(lastListRequest().has('closedFrom')).toBe(false));
    expect(lastListRequest().get('closedTo')).toBe('2026-03-07');
    expect(lastListRequest().get('status')).toBe('Canceled');
  });

  it('sends what is chosen behind More filters: being changed, the closer, no reason', async () => {
    const user = await renderList();
    await openMoreFilters(user);
    await user.selectOptions(select('list.filter.changeRequest'), 'true');
    await user.selectOptions(select('list.filter.closedBy'), 'admin');
    await user.selectOptions(select('list.filter.declineReason'), ':none');
    await waitFor(() => expect(lastListRequest().get('withoutDeclineReason')).toBe('true'));
    expect(lastListRequest().get('beingChanged')).toBe('true');
    expect(lastListRequest().get('closedBy')).toBe('admin');
    expect(lastListRequest().has('declineReason')).toBe(false);
  });

  it('offers every reason by its name, an archived one marked as such', async () => {
    const user = await renderList();
    await openMoreFilters(user);
    expect(within(select('list.filter.declineReason')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      OWN['list.filter.declineReason.all'],
      OWN['list.filter.declineReason.none'],
      'Price too high',
      'Kept old supplier (archived)',
    ]);
  });

  it('with no reason in the list yet, still offers the reason filter with its two fixed choices', async () => {
    serveReasons([]);
    const user = await renderList();
    await openMoreFilters(user);
    expect(within(select('list.filter.declineReason')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      OWN['list.filter.declineReason.all'],
      OWN['list.filter.declineReason.none'],
    ]);
    expect(screen.queryByText(OWN['list.filter.declineReason.unavailable']!)).toBeNull();
  });

  it('does not send a period that ends before it starts, says so outside the closed panel, and keeps both chips to remove a date', async () => {
    const user = await renderList('/quote-requests?closedFrom=2026-03-07&closedTo=2026-03-01');
    expect(lastListRequest().has('closedFrom')).toBe(false);
    expect(lastListRequest().has('closedTo')).toBe(false);
    const region = screen.getByText(OWN['list.filter.closedNotApplied']!).closest('[role="status"]')!;
    const dateChip = (key: string) => screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.includes(OWN[key]!));
    expect(dateChip('list.filter.closedFrom')).toBeDefined();
    await user.click(dateChip('list.filter.closedTo')!);
    await waitFor(() => expect(lastListRequest().get('closedFrom')).toBe('2026-03-07'));
    expect(lastListRequest().has('closedTo')).toBe(false);
    // The live region outlives its text: one mounted together with the text may go unread.
    expect(region.isConnected).toBe(true);
    expect(region.textContent).toBe('');
  });
});
