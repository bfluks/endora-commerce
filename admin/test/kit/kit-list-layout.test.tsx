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

function Harness({ columns = COLUMNS }: { columns?: LayoutColumn<Row>[] }): ReactElement {
  const layout = useListLayout({ listId: 'organizations', columns });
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

function renderList(stored: Record<string, string[]> = {}, columns: LayoutColumn<Row>[] = COLUMNS) {
  server.listLayouts = structuredClone(stored);
  const session = { ...adminSession({ permissions: ['*'] }), preferences: structuredClone(server) };
  return renderWithI18n(
    <StrictMode>
      <AuthProvider initial={session}>
        <Harness columns={columns} />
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
const handleOf = (label: string): HTMLElement =>
  within(rowOf(label)).getByRole('button', { name: say('listLayout.reorder.handle', { label }) });
/** A row's arrow: the touch pair's (inside its group) or the pointer pair's. */
const arrowOf = (label: string, way: 'up' | 'down', pair: 'touch' | 'pointer'): HTMLElement => {
  const name = say(way === 'up' ? 'reorder.moveRowUp' : 'reorder.moveRowDown', { name: label });
  const touch = within(within(rowOf(label)).getByRole('group')).getByRole('button', { name });
  if (pair === 'touch') return touch;
  return within(rowOf(label)).getAllByRole('button', { name }).find((button) => button !== touch)!;
};
const restoreButton = (): HTMLElement => within(dialog()).getByRole('button', { name: say('listLayout.restore') });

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
    const restore = restoreButton();
    restore.focus();
    await user.keyboard('{Enter}');
    expect(drawn()).toBe('name,status,vat');
    expect(status()).toBe(say('listLayout.announce.restored'));
    await waitFor(() => expect(server.listLayouts).toEqual({}));
    // Nothing left to restore: the button says so, keeps focus and ignores the press.
    expect(restore).toHaveAttribute('aria-disabled', 'true');
    expect(restore).not.toBeDisabled();
    expect(restore).toHaveFocus();
    const writes = patchSpy.mock.calls.length;
    await user.keyboard('{Enter}');
    await user.click(restore);
    expect(restore).toHaveFocus();
    expect(patchSpy).toHaveBeenCalledTimes(writes);
  });

  it.each(['touch', 'pointer'] as const)(
    'an arrow that moved its column to the edge keeps focus there and ignores the next press (%s pair)',
    async (pair) => {
      const user = userEvent.setup();
      renderList();
      await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
      arrowOf('Status', 'down', pair).focus();
      await user.keyboard('{Enter}');
      expect(drawn()).toBe('name,vat,status');
      const down = arrowOf('Status', 'down', pair);
      expect(down).toHaveFocus();
      expect(down).toHaveAttribute('aria-disabled', 'true');
      expect(down).not.toBeDisabled();
      await user.keyboard('{Enter}');
      expect(down).toHaveFocus();
      expect(drawn()).toBe('name,vat,status');
      await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'vat', 'status'] }));
      expect(patchSpy).toHaveBeenCalledTimes(1);
      // Positive control: its other arrow still moves it.
      expect(arrowOf('Status', 'up', pair)).not.toHaveAttribute('aria-disabled');
      await user.click(arrowOf('Status', 'up', pair));
      expect(drawn()).toBe('name,status,vat');
    },
  );

  it('says a move again after a restore, though the sentence is the one said before it', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    const movedDown = say('listLayout.reorder.moved', { label: 'Status', index: 3, total: 3 });
    await user.click(arrowOf('Status', 'down', 'touch'));
    expect(status()).toBe(movedDown);
    await user.click(restoreButton());
    expect(status()).toBe(say('listLayout.announce.restored'));
    await user.click(arrowOf('Status', 'down', 'touch'));
    expect(drawn()).toBe('name,vat,status');
    expect(status()).toBe(movedDown);
  });

  it('says a sentence equal to the one in the live region again, in a new node', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    const region = within(dialog()).getByRole('status');
    handleOf('Name').focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    const first = region.firstChild;
    expect(status()).toBe(say('listLayout.reorder.atStart', { label: 'Name' }));
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(status()).toBe(say('listLayout.reorder.atStart', { label: 'Name' }));
    expect(region.firstChild).not.toBe(first);
    expect(region.childNodes).toHaveLength(1);
  });

  it.each([
    ['no own layout stays none', {}, 'name,status,vat'],
    [
      // Rebuilding it from the drawn order would add `name` and move `cf.region`.
      'an own layout stays exactly that one, unavailable column and all',
      { organizations: ['status', 'cf.region', 'vat'] },
      'name,status,vat',
    ],
  ] as const)('a keyboard move cancelled with Escape leaves the preference as before the grab: %s', async (_case, stored, drawnBefore) => {
    const user = userEvent.setup();
    renderList(structuredClone(stored) as Record<string, string[]>);
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    const restoreWas = restoreButton().getAttribute('aria-disabled');
    handleOf('Status').focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    // Positive control: the grab really moved it, and that is stored at once.
    expect(drawn()).not.toBe(drawnBefore);
    await waitFor(() => expect(server.listLayouts).not.toEqual(stored));
    await user.keyboard('{Escape}');
    expect(status()).toBe(
      say('listLayout.reorder.cancelled', { label: 'Status', index: 2, total: 3 }),
    );
    expect(drawn()).toBe(drawnBefore);
    await waitFor(() => expect(server.listLayouts).toEqual(stored));
    expect(restoreButton().getAttribute('aria-disabled')).toBe(restoreWas);
  });


  it('the touch buttons move a column as the keyboard does, and say so', async () => {
    const user = userEvent.setup();
    renderList({ organizations: ['name', 'status', 'vat'] });
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    await user.click(arrowOf('Status', 'down', 'touch'));
    expect(drawn()).toBe('name,vat,status');
    expect(status()).toBe(say('listLayout.reorder.moved', { label: 'Status', index: 3, total: 3 }));
    await user.click(arrowOf('Status', 'up', 'touch'));
    expect(drawn()).toBe('name,status,vat');
    await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'status', 'vat'] }));
  });

  it.each([
    ['an identifying column', COLUMNS, {}, 'Name', 'name,status,vat', 'Status', 'name,vat'],
    [
      'the last shown column of a list with no identifying column',
      COLUMNS.map((c) => ({ ...c, identifying: false })),
      { organizations: ['status'] },
      'Status',
      'status',
      'VAT',
      'status,vat',
    ],
  ] as const)('%s cannot be hidden, while another column changes', async (_case, columns, stored, locked, drawnBefore, other, drawnAfter) => {
    const user = userEvent.setup();
    renderList(structuredClone(stored) as Record<string, string[]>, [...columns]);
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    expect(drawn()).toBe(drawnBefore);
    expect(checkboxOf(locked)).toBeDisabled();
    expect(checkboxOf(locked)).toBeChecked();
    await user.click(checkboxOf(locked));
    expect(drawn()).toBe(drawnBefore);
    // Positive control: the same gesture changes a column that is not locked.
    await user.click(checkboxOf(other));
    expect(drawn()).toBe(drawnAfter);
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
