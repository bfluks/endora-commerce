import { StrictMode, type ReactElement } from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_PREFERENCES_DEFAULTS, type AdminPreferences } from '@endora-commerce/contracts';
import { AuthProvider, apiClient } from '@endora-commerce/admin-kit/lib';
import { ListLayoutButton, useListLayout, type LayoutColumn } from '@endora-commerce/admin-kit/components';
import { adminSession } from '../helpers/render-with-session';
import { renderWithI18n } from '../helpers/render-with-i18n';
import { shippedCoreBundle } from '../helpers/core-bundle';
import { expectNoAxeViolations } from '../helpers/axe';

/**
 * `specs/227-list-layouts/` `contracts/admin-ui.md` §1 — the Columns control
 * over a list's layout: by keyboard alone and by the touch buttons, every step
 * announced, an identifying column never hidden (FR-001, FR-004, FR-007, FR-009).
 * The layout rules themselves are proven in `kit-list-layout-resolve.test.ts`.
 */

const core = shippedCoreBundle('en');
const say = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, String(v)), core.core![key]!);

interface Row {
  id: string;
}
const column = (id: string, label: string, extra: Partial<LayoutColumn<Row>> = {}): LayoutColumn<Row> => ({
  id,
  header: label,
  label,
  builtIn: true,
  render: () => id,
  ...extra,
});
const COLUMNS: LayoutColumn<Row>[] = [
  column('name', 'Name', { identifying: true, primary: true }),
  column('status', 'Status'),
  column('vat', 'VAT'),
  column('city', 'City', { builtIn: false }),
];

function Harness(): ReactElement {
  const layout = useListLayout({ listId: 'organizations', columns: COLUMNS });
  return (
    <div>
      <output data-testid="drawn">{layout.columns.map((c) => c.id).join(',')}</output>
      <ListLayoutButton layout={layout} />
    </div>
  );
}

let server: AdminPreferences;
let patchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  server = structuredClone(ADMIN_PREFERENCES_DEFAULTS);
  patchSpy = vi.spyOn(apiClient, 'patch').mockImplementation(async (_path: string, body: unknown) => {
    const layouts = (body as { listLayouts?: Record<string, string[] | null> }).listLayouts ?? {};
    for (const [list, layout] of Object.entries(layouts)) {
      if (layout === null) delete server.listLayouts[list];
      else server.listLayouts[list] = layout;
    }
    return { data: structuredClone(server) };
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderList(stored: Record<string, string[]> = {}) {
  server.listLayouts = structuredClone(stored);
  const session = { ...adminSession({ permissions: ['*'] }), preferences: structuredClone(server) };
  return renderWithI18n(
    <StrictMode>
      <AuthProvider initial={session}>
        <Harness />
      </AuthProvider>
    </StrictMode>,
    core,
  );
}

const drawn = (): string => screen.getByTestId('drawn').textContent ?? '';
const dialog = (): HTMLElement => screen.getByRole('dialog');
const status = (): string => within(dialog()).getByRole('status').textContent ?? '';
const checkboxOf = (label: string): HTMLElement => within(dialog()).getByRole('checkbox', { name: label });
const rowOf = (label: string): HTMLElement => checkboxOf(label).closest('[role="listitem"]') as HTMLElement;

describe('ListLayoutButton', () => {
  it('by keyboard alone: hide, show, move and restore, each step announced and drawn at once', async () => {
    const user = userEvent.setup();
    renderList();
    expect(drawn()).toBe('name,status,vat');

    await user.tab();
    await user.keyboard('{Enter}');
    expect(dialog()).toBeTruthy();

    // Hide VAT: focus stays on its checkbox, now under the other heading.
    checkboxOf('VAT').focus();
    await user.keyboard(' ');
    expect(drawn()).toBe('name,status');
    expect(document.activeElement).toBe(checkboxOf('VAT'));
    expect(checkboxOf('VAT')).not.toBeChecked();
    expect(status()).toBe(say('listLayout.announce.hidden', { label: 'VAT' }));

    // Show City: it joins the end of the layout.
    checkboxOf('City').focus();
    await user.keyboard(' ');
    expect(drawn()).toBe('name,status,city');
    expect(status()).toBe(say('listLayout.announce.shown', { label: 'City' }));

    // Move City up with its handle: pick it up, arrow, drop.
    within(rowOf('City')).getByRole('button', { name: say('listLayout.reorder.handle', { label: 'City' }) }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    expect(drawn()).toBe('name,city,status');
    expect(status()).toBe(say('listLayout.reorder.moving', { label: 'City', index: 2, total: 3 }));
    await user.keyboard(' ');

    await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'city', 'status'] }));

    // Restore: the own layout is forgotten on the server and the built-in one drawn.
    const restore = within(dialog()).getByRole('button', { name: say('listLayout.restore') });
    restore.focus();
    await user.keyboard('{Enter}');
    expect(drawn()).toBe('name,status,vat');
    expect(status()).toBe(say('listLayout.announce.restored'));
    await waitFor(() => expect(server.listLayouts).toEqual({}));
    expect(restore).toBeDisabled();
  });

  it('the touch buttons move a column as the keyboard does, and say so', async () => {
    const user = userEvent.setup();
    renderList({ organizations: ['name', 'status', 'vat'] });
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    await user.click(within(rowOf('Status')).getByRole('button', { name: say('reorder.moveDown') }));
    expect(drawn()).toBe('name,vat,status');
    expect(status()).toBe(say('listLayout.reorder.moved', { label: 'Status', index: 3, total: 3 }));
    await user.click(within(rowOf('Status')).getByRole('button', { name: say('reorder.moveUp') }));
    expect(drawn()).toBe('name,status,vat');
    await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'status', 'vat'] }));
  });

  it('an identifying column cannot be hidden, while its neighbour can', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    expect(checkboxOf('Name')).toBeDisabled();
    await user.click(checkboxOf('Name'));
    expect(drawn()).toBe('name,status,vat');
    // Positive control: the same gesture hides a column that does not identify the record.
    await user.click(checkboxOf('Status'));
    expect(drawn()).toBe('name,vat');
    expect(patchSpy).toHaveBeenCalledTimes(1);
  });

  it('a change made while a column is unavailable keeps its place in the stored layout', async () => {
    const user = userEvent.setup();
    renderList({ organizations: ['name', 'cf.region', 'status'] });
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    await user.click(checkboxOf('City'));
    await waitFor(() =>
      expect(server.listLayouts).toEqual({ organizations: ['name', 'cf.region', 'status', 'city'] }),
    );
  });

  it('axe finds nothing in the open dialog, with a column in each group', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    await expectNoAxeViolations(document.body);
  });
});
