import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactElement } from 'react';
import { ADMIN_PREFERENCES_DEFAULTS } from '@endora-commerce/contracts';
import { renderWithI18n } from '../../helpers/render-with-i18n';
import { shippedCoreBundle, shippedModuleBundle } from '../../helpers/core-bundle';
import { adminSession, modulePresence, withSession } from '../../helpers/render-with-session';
import { setMobileViewport } from '../../setup';

/**
 * `specs/227-list-layouts/` T111, T112, T114 — the Organizations list draws the
 * reader's own layout (FR-002, FR-007, FR-011, FR-024), the moderation queue
 * draws the same one with *Waiting because* composed in (FR-008, FR-013), and
 * the phone card follows it (FR-009). The layout rules themselves, and the
 * Columns dialog, are the kit's (`kit-list-layout*.test.ts*`).
 */

const getSpy = vi.fn();
vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
  return { ...actual, apiClient: { get: (...a: unknown[]) => getSpy(...a), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } };
});
const { OrganizationsList } = await import('../../../../packages/modules/organizations/src/admin/pages/OrganizationsList');
const { OrganizationModerationQueuePage } = await import(
  '../../../../packages/modules/organizations/src/admin/pages/OrganizationModerationQueuePage'
);

const bundle = { ...shippedCoreBundle('en'), ...shippedModuleBundle('organizations', 'en') };
const core = bundle.core!;
const own = bundle.organizations!;

const COMPANY = {
  id: '00000000-0000-4000-8000-0000002271a1',
  name: 'Acme',
  taxId: '5260001246',
  isPersonal: false,
  status: 'pending_verification',
  vatStatus: 'vat_payer',
  registeredAddress: { street: 'ul. Długa 12/4', city: 'Gdańsk', postalCode: '80-831', country: 'PL' },
  createdAt: '2026-05-01T09:00:00.000Z',
  moderation: null,
};
const PERSON = {
  ...COMPANY,
  id: '00000000-0000-4000-8000-0000002271a2',
  name: 'Jan Kowalski',
  taxId: null,
  isPersonal: true,
  registeredAddress: { street: 'Polna 1', city: 'Kraków', postalCode: '30-001', country: 'PL' },
};

/** Every set of column headers the table showed, in the order it showed them. */
function recordHeaders(): string[][] {
  const seen: string[][] = [];
  const take = (): void => {
    const heads = [...document.querySelectorAll('thead th')].map((th) => th.textContent ?? '');
    if (heads.length > 0 && heads.join('|') !== seen.at(-1)?.join('|')) seen.push(heads);
  };
  new MutationObserver(take).observe(document.body, { childList: true, subtree: true, characterData: true });
  return seen;
}

function renderAt(path: string, element: ReactElement, stored: Record<string, string[]> = {}) {
  const session = {
    ...adminSession({ permissions: ['customers:read'] }),
    preferences: { ...structuredClone(ADMIN_PREFERENCES_DEFAULTS), listLayouts: stored },
  };
  return renderWithI18n(
    withSession(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/organizations" element={element} />
          <Route path="/organizations/moderation" element={element} />
        </Routes>
      </MemoryRouter>,
      { session, presence: modulePresence({ present: ['organizations'] }), contributions: [] },
    ),
    bundle,
  );
}

const headers = (): string[] => screen.getAllByRole('columnheader').map((th) => th.textContent ?? '');
const rowOf = (name: string): HTMLElement => screen.getByText(name).closest('tr')!;
const cellsOf = (name: string): string[] => within(rowOf(name)).getAllByRole('cell').map((td) => td.textContent ?? '');

beforeEach(() => {
  setMobileViewport(false);
  getSpy.mockReset();
  getSpy.mockResolvedValue({ data: [COMPANY, PERSON], meta: { page: 1, pageSize: 20, total: 2 } });
});
afterEach(() => cleanup());

describe('Organizations list — the own layout (227 T111)', () => {
  it('with nothing stored, draws today\'s columns', async () => {
    renderAt('/organizations', <OrganizationsList />);
    await screen.findByText('Acme');
    expect(headers()).toEqual(
      ['name', 'status', 'vat', 'registered'].map((id) => core[`organizations.column.${id}`]),
    );
  });

  it('draws a stored layout from its first paint, with address, city and tax ID from the list answer', async () => {
    const seen = recordHeaders();
    renderAt('/organizations', <OrganizationsList />, { organizations: ['city', 'name', 'taxId', 'address'] });
    await screen.findByText('Acme');
    const expected = [own['list.column.city'], core['organizations.column.name'], core['organizations.column.taxId'], own['list.column.address']];
    expect(seen).toEqual([expected]);

    const [city, , taxId, address] = cellsOf('Acme');
    expect(city).toBe('Gdańsk');
    expect(taxId).toBe('5260001246');
    expect(address).toContain('ul. Długa 12/4');
    expect(address).toContain('80-831 Gdańsk');
    // A personal Organization has no tax ID: the cell says so as the other
    // lists' empty cells do, never blank and never a raw `null`.
    const personTaxId = cellsOf('Jan Kowalski')[2]!;
    expect(personTaxId.trim()).not.toBe('');
    expect(personTaxId).not.toContain('null');
    expect(personTaxId).not.toBe(taxId);
  });

  it('draws the name first and as the link to the record when a stored layout leaves it out', async () => {
    renderAt('/organizations', <OrganizationsList />, { organizations: ['city', 'status'] });
    await screen.findByText('Acme');
    expect(headers()).toEqual([core['organizations.column.name'], own['list.column.city'], core['organizations.column.status']]);
    expect(screen.getByRole('link', { name: 'Acme' })).toHaveAttribute('href', `/organizations/${COMPANY.id}`);
  });
});

describe('the moderation queue — the same layout (227 T112)', () => {
  const waiting = (): string => own['moderation.policy.column.waitingBecause']!;

  it('draws the stored layout with Waiting because right after status', async () => {
    renderAt('/organizations/moderation', <OrganizationModerationQueuePage />, { organizations: ['city', 'status', 'name'] });
    await screen.findByText('Acme');
    expect(headers()).toEqual([own['list.column.city'], core['organizations.column.status'], waiting(), core['organizations.column.name']]);
  });

  it('puts Waiting because last when status is hidden, and never offers it in the Columns dialog', async () => {
    const user = userEvent.setup();
    renderAt('/organizations/moderation', <OrganizationModerationQueuePage />, { organizations: ['name', 'city'] });
    await screen.findByText('Acme');
    expect(headers()).toEqual([core['organizations.column.name'], own['list.column.city'], waiting()]);

    await user.click(screen.getByRole('button', { name: core['listLayout.button']! }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('checkbox', { name: own['list.column.city']! })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: own['list.column.address']! })).not.toBeChecked();
    expect(within(dialog).queryByRole('checkbox', { name: waiting() })).toBeNull();
  });
});

describe('the phone card follows the layout (227 T114)', () => {
  const cardOf = (name: string): HTMLElement => screen.getByText(name).closest('.b2b-responsive-card') as HTMLElement;

  it('shows a chosen VAT, in the chosen order, which the built-in layout leaves off the card', async () => {
    setMobileViewport(true);
    const vat = own['vatStatus.vat_payer']!;
    const status = core['organizationStatusBadge.pending_verification']!;
    const builtIn = renderAt('/organizations', <OrganizationsList />);
    await screen.findByText('Acme');
    expect(within(cardOf('Acme')).getByText(status)).toBeInTheDocument();
    expect(within(cardOf('Acme')).queryByText(vat)).toBeNull();
    builtIn.unmount();

    renderAt('/organizations', <OrganizationsList />, { organizations: ['name', 'vat', 'status'] });
    await screen.findByText('Acme');
    const card = cardOf('Acme').textContent ?? '';
    expect(card.indexOf(vat)).toBeGreaterThan(-1);
    expect(card.indexOf(vat)).toBeLessThan(card.indexOf(status));
  });
});
