import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactElement } from 'react';
import { ADMIN_PREFERENCES_DEFAULTS } from '@endora-commerce/contracts';
import { formatDateTime } from '@endora-commerce/admin-kit/lib';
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
/**
 * A company the registry told little about: no tax ID yet and an empty
 * registered address. The address cases below are this row with one part set.
 */
const SPARSE = {
  ...COMPANY,
  id: '00000000-0000-4000-8000-0000002271a2',
  name: 'Nowa Firma',
  taxId: null,
  registeredAddress: { street: '', city: '', postalCode: '', country: '' },
};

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
  getSpy.mockResolvedValue({ data: [COMPANY, SPARSE], meta: { page: 1, pageSize: 20, total: 2 } });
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

  it('draws a stored layout with address, city and tax ID from the list answer, a dash where one is missing', async () => {
    renderAt('/organizations', <OrganizationsList />, { organizations: ['city', 'name', 'taxId', 'address'] });
    await screen.findByText('Acme');
    expect(headers()).toEqual([
      own['list.column.city'],
      core['organizations.column.name'],
      core['organizations.column.taxId'],
      own['list.column.address'],
    ]);
    // The name cell is the link alone: the tax ID under the name is the phone card's.
    expect(cellsOf('Acme')).toEqual(['Gdańsk', 'Acme', '5260001246', 'ul. Długa 12/4, 80-831 Gdańsk, Poland']);
    expect(cellsOf('Nowa Firma')).toEqual(['—', 'Nowa Firma', '—', '—']);
  });

  it('writes the address from the parts there are, and a country the runtime cannot name as its code', async () => {
    const at = (name: string, address: Partial<typeof COMPANY.registeredAddress>, id: string) => ({
      ...SPARSE,
      id,
      name,
      registeredAddress: { ...COMPANY.registeredAddress, ...address },
    });
    getSpy.mockResolvedValue({
      data: [
        at('No City', { street: '', city: null as unknown as string }, '00000000-0000-4000-8000-0000002271a3'),
        at('Bad Country', { country: 'XYZ' }, '00000000-0000-4000-8000-0000002271a4'),
      ],
      meta: { page: 1, pageSize: 20, total: 2 },
    });
    renderAt('/organizations', <OrganizationsList />, { organizations: ['name', 'address'] });
    await screen.findByText('No City');
    expect(cellsOf('No City')).toEqual(['No City', '80-831, Poland']);
    expect(cellsOf('Bad Country')).toEqual(['Bad Country', 'ul. Długa 12/4, 80-831 Gdańsk, XYZ']);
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

  it('leaves VAT and the registration date off the built-in card, and shows them where a layout chooses them, in its order', async () => {
    setMobileViewport(true);
    const vat = own['vatStatus.vat_payer']!;
    const registered = formatDateTime(COMPANY.createdAt, 'en');
    const status = core['organizationStatusBadge.pending_verification']!;
    const builtIn = renderAt('/organizations', <OrganizationsList />);
    await screen.findByText('Acme');
    const builtInCard = cardOf('Acme').textContent ?? '';
    expect(builtInCard).toContain(status);
    expect(builtInCard).not.toContain(vat);
    expect(builtInCard).not.toContain(registered);
    builtIn.unmount();

    renderAt('/organizations', <OrganizationsList />, { organizations: ['name', 'vat', 'registered', 'status'] });
    await screen.findByText('Acme');
    const card = cardOf('Acme').textContent ?? '';
    expect(card.indexOf(vat)).toBeGreaterThan(-1);
    expect(card.indexOf(registered)).toBeGreaterThan(card.indexOf(vat));
    expect(card.indexOf(status)).toBeGreaterThan(card.indexOf(registered));
  });
});
