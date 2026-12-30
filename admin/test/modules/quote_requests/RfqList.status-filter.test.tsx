import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { installOffsetParentShim } from '../../helpers/layout-shim';
import {
  CORE,
  OWN,
  chipName,
  lastListRequest,
  renderRfqList,
  row,
  rowOf,
  saveViewAs,
  savedViewsSelect,
  stubListApi,
  view,
} from './rfq-list-fixtures';

/**
 * Issue #3659 — the status filter offers the names the rows show. `Created from admin`, which no row
 * shows, is not offered; an address or a saved view that carries it is still asked for as it is.
 */

vi.mock('@endora-commerce/admin-kit/lib', async (importOriginal) =>
  (await import('./rfq-list-api')).mockKitLib(await importOriginal<object>()),
);

installOffsetParentShim();

const { RfqList } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqList');

type User = ReturnType<typeof userEvent.setup>;

const STATUS = CORE['rfq.list.field.status']!;
const LEGACY = 'Created from admin';
const LEGACY_LABEL = CORE['rfq.status.createdFromAdmin']!;
const UNSHARED_LABEL = OWN['share.badge.unshared']!;
const AWAITING_LABEL = CORE['rfq.list.badge.awaitingCustomer']!;

const LEGACY_VIEW = view('11111111-1111-4111-8111-111111111111', 'Ours', {
  filters: { scope: 'all', status: [LEGACY, 'Approved'] },
});
const NAMED_VIEW = view('22222222-2222-4222-8222-222222222222', 'Waiting', {
  filters: { scope: 'all', status: ['awaiting_customer', 'Archived'] },
});

/** One row per name the column can show, in the order the filter offers them. */
const ROWS = [
  row(8, { status: LEGACY, sharedWithCustomer: false, awaitingCustomerRevisionAcceptance: true }),
  row(7, { status: LEGACY, sharedWithCustomer: true, awaitingCustomerRevisionAcceptance: true }),
  row(6, { status: 'Pending' }),
  row(5, { status: 'Approved' }),
  row(4, { status: 'Completed' }),
  row(3, { status: 'Canceled' }),
  row(2, { status: 'Expired' }),
  row(1, { status: 'Superseded' }),
];

beforeEach(() => stubListApi({ rows: ROWS, views: [LEGACY_VIEW, NAMED_VIEW] }));

const renderList = (path?: string): Promise<User> =>
  renderRfqList(RfqList, { ...(path ? { path } : {}), firstRow: 'RFQ-8', firstView: LEGACY_VIEW.name });

async function openFilter(user: User): Promise<HTMLElement> {
  const trigger = screen.getByRole('button', { name: STATUS, expanded: false });
  await user.click(trigger);
  return within(trigger.parentElement as HTMLElement).getByRole('listbox');
}
const chip = (label: string): HTMLElement => screen.getByRole('button', { name: chipName(`${STATUS}: ${label}`) });

describe('RfqList — the status filter', () => {
  it('offers exactly the names the rows show', async () => {
    const user = await renderList();
    const offered = within(await openFilter(user)).getAllByRole('checkbox').map((box) => box.closest('label')?.textContent);
    expect(offered).toHaveLength(ROWS.length);
    ROWS.forEach((r, index) => {
      expect(within(rowOf(r.businessId)).getByText(offered[index]!), r.businessId).toBeInTheDocument();
    });
  });

  it('sends the chosen names, shows each as a chip, and saves them in a view', async () => {
    const user = await renderList();
    const filter = await openFilter(user);
    await user.click(within(filter).getByLabelText(UNSHARED_LABEL));
    await user.click(within(filter).getByLabelText(AWAITING_LABEL));
    await waitFor(() => expect(lastListRequest().get('status')).toBe('unshared,awaiting_customer'));

    const body = await saveViewAs(user, 'Open');
    expect(body['filters']).toMatchObject({ status: ['unshared', 'awaiting_customer'] });

    await user.click(chip(UNSHARED_LABEL));
    await waitFor(() => expect(lastListRequest().get('status')).toBe('awaiting_customer'));
    expect(chip(AWAITING_LABEL)).toBeInTheDocument();
  });

  it('reads a shown name from the address and from a saved view, dropping one it does not know', async () => {
    const user = await renderList('/quote-requests?status=unshared');
    expect(lastListRequest().get('status')).toBe('unshared');
    await user.selectOptions(savedViewsSelect(), NAMED_VIEW.id);
    await waitFor(() => expect(lastListRequest().get('status')).toBe('awaiting_customer'));
  });

  it('keeps `Created from admin` from an address, and lets go of it', async () => {
    const user = await renderList(`/quote-requests?status=${encodeURIComponent(LEGACY)}`);
    expect(lastListRequest().get('status')).toBe(LEGACY);

    // Picking another name keeps it: it is listed for as long as it is chosen.
    await user.click(within(await openFilter(user)).getByLabelText(AWAITING_LABEL));
    await waitFor(() => expect(lastListRequest().get('status')?.split(',').sort()).toEqual([LEGACY, 'awaiting_customer']));

    await user.click(chip(LEGACY_LABEL));
    await waitFor(() => expect(lastListRequest().get('status')).toBe('awaiting_customer'));
    expect(screen.queryByLabelText(LEGACY_LABEL)).toBeNull();
  });

  it('keeps `Created from admin` from a saved view', async () => {
    const user = await renderList();
    await user.selectOptions(savedViewsSelect(), LEGACY_VIEW.id);
    await waitFor(() => expect(lastListRequest().get('status')).toBe(`${LEGACY},Approved`));
    expect(chip(LEGACY_LABEL)).toBeInTheDocument();
  });
});
