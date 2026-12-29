import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AdminQuoteDeclineReport } from '@endora-commerce/contracts';
import { renderWithI18n } from '../../helpers/render-with-i18n';
import { adminSession, withSession } from '../../helpers/render-with-session';
import { api } from './rfq-list-api';
import { CORE, OWN } from './rfq-list-fixtures';

/**
 * `specs/225-quote-decline-reasons/` T047 (FR-042; admin-api.md §5, ui.md *Report*) — the decline
 * report asks for its period, and every count opens the list holding exactly its quotes: each link
 * carries the scope, the sharing, the status and the period, and its own reason and closer. What no
 * filter can name alone, and what holds nothing, is plain text.
 */

vi.mock('@endora-commerce/admin-kit/lib', async (importOriginal) =>
  (await import('./rfq-list-api')).mockKitLib(await importOriginal<object>()),
);

const { DeclineReportPage } = await import('../../../../packages/modules/quote_requests/src/admin/pages/DeclineReportPage');

type Report = AdminQuoteDeclineReport['data'];
const ENDPOINT = '/api/v1/admin/quote-requests/decline-report';
const cell = (count: number, share = 0) => ({ count, share });

function reportOf(closerNotRecorded: number): Report {
  return {
    range: { from: '2026-03-01', to: '2026-03-07', timeZone: 'Europe/Warsaw' },
    rows: [
      { reason: { code: 'price_too_high', name: 'Price too high', archived: false }, customer: cell(3, 0.75), admin: cell(0), total: cell(3, 0.6) },
      { reason: null, customer: cell(1, 0.25), admin: cell(1, 1), total: cell(2, 0.4) },
    ],
    totals: { customer: 4, admin: 1, closerNotRecorded, total: 5 + closerNotRecorded },
  };
}

function render(
  path = '/quote-requests/decline-report?from=2026-03-01&to=2026-03-07',
  { language = 'en', own = OWN }: { language?: 'en' | 'pl'; own?: Record<string, string> } = {},
) {
  renderWithI18n(
    withSession(
      <MemoryRouter initialEntries={[path]}>
        <DeclineReportPage />
      </MemoryRouter>,
      { session: adminSession({ permissions: ['rfqs:read'] }) },
    ),
    { core: CORE, quote_requests: own },
    { language },
  );
}

/** The query of the link in `row`, `column` (0 = customer, 1 = operator, 2 = total), or null for plain text. */
function linkIn(rowName: string, column: number): URLSearchParams | null {
  const tableRow = screen.getByRole('rowheader', { name: new RegExp(`^${rowName}`) }).closest('tr')!;
  const link = within(within(tableRow).getAllByRole('cell')[column]!).queryByRole('link');
  return link === null ? null : new URLSearchParams(link.getAttribute('href')!.split('?')[1]);
}
const BASE = { scope: 'all', status: 'Canceled', sharing: 'shared', closedFrom: '2026-03-01', closedTo: '2026-03-07' };

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.get.mockResolvedValue({ data: reportOf(2) });
});

describe('DeclineReportPage (specs/225-quote-decline-reasons/, FR-042)', () => {
  it('asks for the period in the address and names the time zone it was counted in', async () => {
    render();
    await screen.findByRole('table');
    expect(api.get).toHaveBeenCalledWith(`${ENDPOINT}?from=2026-03-01&to=2026-03-07`);
    expect(screen.getByText(OWN['report.timeZone']!.replace('{zone}', 'Europe/Warsaw'))).toBeInTheDocument();
  });

  it('links every count to the list with the base filters and its own reason and closer', async () => {
    render();
    await screen.findByRole('table');
    expect(Object.fromEntries(linkIn('Price too high', 0)!)).toEqual({ ...BASE, declineReason: 'price_too_high', closedBy: 'customer' });
    expect(Object.fromEntries(linkIn('Price too high', 2)!)).toEqual({ ...BASE, declineReason: 'price_too_high' });
    expect(Object.fromEntries(linkIn(OWN['report.row.noReason']!, 1)!)).toEqual({ ...BASE, withoutDeclineReason: 'true', closedBy: 'admin' });
    // The grand total holds the quotes whose closer is not recorded too: no reason, no closer.
    expect(Object.fromEntries(linkIn(OWN['report.row.total']!, 2)!)).toEqual(BASE);
  });

  it('shows as plain text a count of nothing, the closer not recorded, and the no-reason total while that is above 0', async () => {
    render();
    await screen.findByRole('table');
    expect(linkIn('Price too high', 1)).toBeNull();
    expect(linkIn(OWN['report.row.closerNotRecorded']!, 2)).toBeNull();
    expect(linkIn(OWN['report.row.noReason']!, 2)).toBeNull();
    expect(screen.getAllByRole('link').filter((l) => l.textContent === '5' || l.textContent === '7')).toHaveLength(1);
  });

  it('links the no-reason total, and shows no closer-not-recorded row, once every closer is recorded', async () => {
    api.get.mockResolvedValue({ data: reportOf(0) });
    render();
    await screen.findByRole('table');
    expect(Object.fromEntries(linkIn(OWN['report.row.noReason']!, 2)!)).toEqual({ ...BASE, withoutDeclineReason: 'true' });
    expect(screen.queryByRole('rowheader', { name: new RegExp(`^${OWN['report.row.closerNotRecorded']}`) })).toBeNull();
  });

  it('says so when the period holds no canceled quote', async () => {
    api.get.mockResolvedValue({
      data: { range: reportOf(0).range, rows: [], totals: { customer: 0, admin: 0, closerNotRecorded: 0, total: 0 } },
    });
    render();
    expect(await screen.findByText(OWN['report.empty.title']!)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('offers a retry after a failed read, and shows the report once it succeeds', async () => {
    api.get.mockRejectedValueOnce(new Error('network'));
    const user = userEvent.setup();
    render();
    expect(await screen.findByText(OWN['report.error']!)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: CORE['common.action.retry']! }));
    await screen.findByRole('table');
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['en', '12,345', '1,234'],
    ['pl', '12\u00a0345', '1234'],
  ] as const)('groups the digits of the counts in %s', async (language, large, small) => {
    const report = reportOf(0);
    report.rows[0] = { ...report.rows[0]!, customer: cell(12345, 0.9), total: cell(12345, 0.9) };
    api.get.mockResolvedValue({ data: { ...report, totals: { customer: 12346, admin: 1234, closerNotRecorded: 0, total: 13580 } } });
    render(undefined, { language });
    await screen.findByRole('table');
    const tableRow = screen.getByRole('rowheader', { name: /^Price too high/ }).closest('tr')!;
    expect(within(tableRow).getAllByRole('link').map((l) => l.textContent)).toEqual([large, large]);
    const totals = screen.getByRole('rowheader', { name: OWN['report.row.total']! }).closest('tr')!;
    expect(within(totals).getAllByRole('link')[1]!.textContent).toBe(small);
  });

  it('names each closer column in full to a screen reader, however short its heading, and says what a share is of', async () => {
    render(undefined, { own: { ...OWN, 'report.column.customer': 'Cust.', 'report.column.admin': 'Op.' } });
    const table = await screen.findByRole('table');
    expect(screen.getByRole('columnheader', { name: OWN['report.column.customer.full']! })).toHaveTextContent('Cust.');
    expect(screen.getByRole('columnheader', { name: OWN['report.column.admin.full']! })).toHaveTextContent('Op.');
    expect(table).toHaveAccessibleDescription(OWN['report.sharesNote']!);
  });

  it('does not ask for a period that ends before it starts, and says why', async () => {
    render('/quote-requests/decline-report?from=2026-03-07&to=2026-03-01');
    expect(await screen.findByRole('alert')).toHaveTextContent(OWN['report.filter.invalid']!);
    await waitFor(() => expect(api.get).not.toHaveBeenCalled());
  });
});
