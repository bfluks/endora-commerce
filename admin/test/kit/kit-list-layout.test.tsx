import { StrictMode, type ReactElement } from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_PREFERENCES_DEFAULTS, type AdminPreferences } from '@endora-commerce/contracts';
import { AuthProvider, apiClient } from '@endora-commerce/admin-kit/lib';
import {
  ListLayoutButton,
  useListLayout,
  type LayoutColumn,
  type ListLayoutView,
} from '@endora-commerce/admin-kit/components';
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

function Harness({
  columns = COLUMNS,
  view = null,
}: {
  columns?: LayoutColumn<Row>[];
  view?: ListLayoutView | null;
}): ReactElement {
  const layout = useListLayout({ listId: 'organizations', columns, view });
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

function renderList(
  stored: Record<string, string[]> = {},
  columns: LayoutColumn<Row>[] = COLUMNS,
  { loaded = true }: { loaded?: boolean } = {},
) {
  server.listLayouts = structuredClone(stored);
  const session = { ...adminSession({ permissions: ['*'] }), preferences: loaded ? structuredClone(server) : null };
  let current: { offered: LayoutColumn<Row>[]; applied: ListLayoutView | null } = { offered: columns, applied: null };
  const tree = (): ReactElement => (
    <StrictMode>
      <AuthProvider initial={session}>
        <Harness columns={current.offered} view={current.applied} />
      </AuthProvider>
    </StrictMode>
  );
  const rendered = renderWithI18n(tree(), core);
  /** The screen offers other columns now (a custom field that loads late, a permission). */
  const offer = (offered: LayoutColumn<Row>[]): void => {
    current = { ...current, offered };
    rendered.rerender(tree());
  };
  /** The screen applies a saved view's columns, a new object for each view applied, or clears it. */
  const apply = (applied: ListLayoutView | null): void => {
    current = { ...current, applied };
    act(() => rendered.rerender(tree()));
  };
  return { ...rendered, offer, apply };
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
const closeButton = (): HTMLElement => within(dialog()).getByRole('button', { name: say('common.action.close') });
const openDialog = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
};
/** Pick a column up by its handle and move it with the arrow keys, dropping nothing. */
const grabAndMove = async (user: ReturnType<typeof userEvent.setup>, label: string, keys: string): Promise<void> => {
  handleOf(label).focus();
  await user.keyboard(' ');
  await user.keyboard(keys);
};
/** The labels of the dialog's shown group, in order. */
const shownInDialog = (): string[] =>
  within(dialog())
    .getAllByRole('listitem')
    .filter((row) => row.hasAttribute('aria-posinset'))
    .map((row) => within(row).getByRole('checkbox').closest('label')?.textContent?.trim() ?? '');
const layoutPatches = (): unknown[] =>
  (patchSpy.mock.calls as unknown[][]).map(([, body]) => (body as { listLayouts?: unknown }).listLayouts);

/** The next preferences GET waits for `resolve`; it answers what the server holds then. */
function heldLoad(): { resolve: () => Promise<void> } {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(apiClient, 'get').mockImplementation(async () => {
    await gate;
    return { data: structuredClone(server) };
  });
  return {
    resolve: async (): Promise<void> => {
      await act(async () => release());
    },
  };
}
function comeToForeground(): void {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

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
    ['no own layout', {}, 'name,status,vat'],
    ['an own layout with an unavailable column', { organizations: ['status', 'cf.region', 'vat'] }, 'name,status,vat'],
  ] as const)('a keyboard grab is drawn at once, stores nothing, and Escape draws the stored layout again: %s', async (_case, stored, drawnBefore) => {
    const user = userEvent.setup();
    renderList(structuredClone(stored) as Record<string, string[]>);
    await openDialog(user);
    const restoreWas = restoreButton().getAttribute('aria-disabled');
    await grabAndMove(user, 'Status', '{ArrowDown}');
    // Positive control: the grab really moved it, in the dialog and behind it.
    expect(drawn()).toBe('name,vat,status');
    expect(shownInDialog()).toEqual(['Name', 'VAT', 'Status']);
    await user.keyboard('{Escape}');
    expect(status()).toBe(say('listLayout.reorder.cancelled', { label: 'Status', index: 2, total: 3 }));
    expect(drawn()).toBe(drawnBefore);
    expect(handleOf('Status')).toHaveFocus();
    expect(handleOf('Status')).toHaveAttribute('aria-pressed', 'false');
    expect(restoreButton().getAttribute('aria-disabled')).toBe(restoreWas);
    expect(patchSpy).not.toHaveBeenCalled();
    expect(server.listLayouts).toEqual(stored);
  });

  it('a drop stores the moved order exactly once, and a drop without a move stores nothing', async () => {
    const user = userEvent.setup();
    renderList();
    await openDialog(user);
    await grabAndMove(user, 'Status', '{ArrowDown}{ArrowUp}');
    await user.keyboard(' ');
    expect(status()).toBe(say('listLayout.reorder.dropped', { label: 'Status', index: 2, total: 3 }));
    expect(patchSpy).not.toHaveBeenCalled();
    // Positive control: a drop after a real move stores it, once, though three moves led there.
    await grabAndMove(user, 'Status', '{ArrowDown}{ArrowUp}{ArrowDown}');
    expect(patchSpy).not.toHaveBeenCalled();
    await user.keyboard(' ');
    expect(drawn()).toBe('name,vat,status');
    expect(handleOf('Status')).toHaveFocus();
    await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'vat', 'status'] }));
    expect(layoutPatches()).toEqual([{ organizations: ['name', 'vat', 'status'] }]);
  });

  it.each([
    ['the load finishes before Escape', true],
    ['the load finishes after Escape', false],
  ] as const)('preferences unavailable, a keyboard grab never touches the stored layout: %s', async (_case, loadFirst) => {
    const user = userEvent.setup();
    const load = heldLoad();
    renderList({ organizations: ['status', 'city'] }, COLUMNS, { loaded: false });
    await openDialog(user);
    expect(drawn()).toBe('name,status,vat');
    await grabAndMove(user, 'Status', '{ArrowDown}');
    expect(drawn()).toBe('name,vat,status');
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    if (loadFirst) {
      await load.resolve();
      // The grab was bound to the layout it started from: it ends, cancelled, at the true place.
      expect(drawn()).toBe('name,status,city');
      expect(handleOf('Status')).toHaveAttribute('aria-pressed', 'false');
      expect(handleOf('Status')).toHaveFocus();
      expect(status()).toBe(say('listLayout.reorder.cancelled', { label: 'Status', index: 2, total: 3 }));
      await user.keyboard('{Escape}');
    } else {
      await user.keyboard('{Escape}');
      expect(drawn()).toBe('name,status,vat');
      expect(status()).toBe(say('listLayout.reorder.cancelled', { label: 'Status', index: 2, total: 3 }));
      await load.resolve();
    }
    expect(drawn()).toBe('name,status,city');
    expect(patchSpy).not.toHaveBeenCalled();
    expect(server.listLayouts).toEqual({ organizations: ['status', 'city'] });
    // Positive control: a change now is written, over the stored layout it was built from.
    if (screen.queryByRole('dialog') === null) await openDialog(user);
    await user.click(arrowOf('City', 'up', 'touch'));
    await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'city', 'status'] }));
  });

  it('a stored layout that changes during a grab ends it, cancelled, and draws the stored one', async () => {
    const user = userEvent.setup();
    renderList({ organizations: ['status', 'vat'] });
    vi.spyOn(apiClient, 'get').mockImplementation(async () => ({ data: structuredClone(server) }));
    await openDialog(user);
    await grabAndMove(user, 'Status', '{ArrowDown}');
    expect(drawn()).toBe('name,vat,status');
    // Another device stores another layout; the foreground refetch brings it.
    server.listLayouts = { organizations: ['city', 'status'] };
    comeToForeground();
    await waitFor(() => expect(drawn()).toBe('name,city,status'));
    expect(handleOf('Status')).toHaveAttribute('aria-pressed', 'false');
    expect(handleOf('Status')).toHaveFocus();
    expect(status()).toBe(say('listLayout.reorder.cancelled', { label: 'Status', index: 3, total: 3 }));
    // The arrow keys now move focus, not the column.
    await user.keyboard('{ArrowUp}');
    expect(handleOf('City')).toHaveFocus();
    expect(drawn()).toBe('name,city,status');
    expect(patchSpy).not.toHaveBeenCalled();
    expect(server.listLayouts).toEqual({ organizations: ['city', 'status'] });
  });

  it.each([
    ['a refetch with equal content', async (): Promise<void> => {
      const get = vi.spyOn(apiClient, 'get').mockImplementation(async () => ({ data: structuredClone(server) }));
      comeToForeground();
      await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
      await act(async () => {});
    }],
    ['a new columns array with the same ids and other labels', async (offer: (c: LayoutColumn<Row>[]) => void): Promise<void> => {
      act(() => offer(COLUMNS.map((c) => (c.id === 'city' ? { ...c, label: 'Town', header: 'Town' } : { ...c }))));
    }],
  ] as const)('%s during a grab keeps the grab', async (_case, happen) => {
    const user = userEvent.setup();
    const { offer } = renderList({ organizations: ['status', 'vat'] });
    await openDialog(user);
    await grabAndMove(user, 'Status', '{ArrowDown}');
    const announced = status();
    await happen(offer);
    expect(handleOf('Status')).toHaveAttribute('aria-pressed', 'true');
    expect(handleOf('Status')).toHaveFocus();
    expect(drawn()).toBe('name,vat,status');
    expect(status()).toBe(announced);
    expect(patchSpy).not.toHaveBeenCalled();
    await user.keyboard(' ');
    await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'vat', 'status'] }));
    expect(layoutPatches()).toEqual([{ organizations: ['name', 'vat', 'status'] }]);
  });

  it('a stored column offered during a grab ends it, cancelled, and keeps that column in the stored layout', async () => {
    const user = userEvent.setup();
    const { offer } = renderList({ organizations: ['status', 'cf.region', 'vat'] });
    await openDialog(user);
    await grabAndMove(user, 'Status', '{ArrowDown}');
    expect(drawn()).toBe('name,vat,status');
    // The custom field loads late: its column is offered now.
    act(() => offer([...COLUMNS, column('cf.region', 'Region', { builtIn: false })]));
    expect(drawn()).toBe('name,status,cf.region,vat');
    expect(shownInDialog()).toEqual(['Name', 'Status', 'Region', 'VAT']);
    expect(handleOf('Status')).toHaveAttribute('aria-pressed', 'false');
    expect(handleOf('Status')).toHaveFocus();
    expect(status()).toBe(say('listLayout.reorder.cancelled', { label: 'Status', index: 2, total: 4 }));
    // Space now picks Status up again rather than dropping the void preview; Escape puts it back.
    await user.keyboard(' ');
    await user.keyboard('{Escape}');
    expect(drawn()).toBe('name,status,cf.region,vat');
    expect(patchSpy).not.toHaveBeenCalled();
    expect(server.listLayouts).toEqual({ organizations: ['status', 'cf.region', 'vat'] });
  });

  it.each([
    ['a refetch hides it', 'Status'],
    ['the screen no longer offers it', null],
  ] as const)('the held column leaving the shown group ends the grab, said, with focus kept in the dialog: %s', async (_case, focusOn) => {
    const user = userEvent.setup();
    const { offer } = renderList({ organizations: ['status', 'vat'] });
    vi.spyOn(apiClient, 'get').mockImplementation(async () => ({ data: structuredClone(server) }));
    await openDialog(user);
    await grabAndMove(user, 'Status', '{ArrowDown}');
    expect(drawn()).toBe('name,vat,status');
    if (focusOn !== null) {
      server.listLayouts = { organizations: ['vat', 'city'] };
      comeToForeground();
      await waitFor(() => expect(drawn()).toBe('name,vat,city'));
    } else {
      act(() => offer(COLUMNS.filter((c) => c.id !== 'status')));
      expect(drawn()).toBe('name,vat');
    }
    expect(status()).toBe(say('listLayout.announce.hidden', { label: 'Status' }));
    if (focusOn !== null) {
      expect(checkboxOf('Status')).not.toBeChecked();
      expect(checkboxOf('Status')).toHaveFocus();
    } else {
      expect(within(dialog()).queryByRole('checkbox', { name: 'Status' })).toBeNull();
      // The shown group's one tab stop.
      expect(handleOf('Name')).toHaveFocus();
      expect(handleOf('Name')).toHaveAttribute('tabindex', '0');
    }
    // The grab is over: the arrow keys do not move anything.
    await user.keyboard('{ArrowDown}');
    expect(patchSpy).not.toHaveBeenCalled();
  });

  /** Status was grabbed and moved below VAT (`name,vat,status`) when each of these happens. */
  const duringGrab: [string, (user: ReturnType<typeof userEvent.setup>) => Promise<HTMLElement | null>, string, string?][] = [
    ['showing a column', async (user) => { await user.click(checkboxOf('City')); return checkboxOf('City'); }, 'name,vat,status,city', say('listLayout.announce.shown', { label: 'City' })],
    ['hiding a column', async (user) => { await user.click(checkboxOf('VAT')); return checkboxOf('VAT'); }, 'name,status', say('listLayout.announce.hidden', { label: 'VAT' })],
    ['the arrow pair of another column', async (user) => { await user.click(arrowOf('VAT', 'up', 'touch')); return arrowOf('VAT', 'up', 'touch'); }, 'vat,name,status'],
    ['the arrow pair of the held column', async (user) => { await user.click(arrowOf('Status', 'up', 'pointer')); return arrowOf('Status', 'up', 'pointer'); }, 'name,status,vat'],
    [
      'dragging another column',
      async () => {
        fireEvent.dragStart(rowOf('VAT'));
        fireEvent.dragOver(rowOf('Name'));
        fireEvent.drop(rowOf('Name'));
        return null;
      },
      'vat,name,status',
    ],
    ['grabbing another column', async (user) => { handleOf('Name').focus(); await user.keyboard(' '); await user.keyboard(' '); return handleOf('Name'); }, 'name,vat,status'],
  ];

  it.each(duringGrab)('%s during a grab keeps its move first, and a later Escape undoes only its own grab', async (_case, action, after, announced) => {
    const user = userEvent.setup();
    renderList();
    await openDialog(user);
    await grabAndMove(user, 'Status', '{ArrowDown}');
    const acted = await action(user);
    expect(drawn()).toBe(after);
    if (acted) expect(acted).toHaveFocus();
    expect(handleOf('Status')).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(server.listLayouts).toEqual({ organizations: after.split(',') }));
    // Its own sentence is the last word, once the stored layout has moved under the grab too.
    if (announced !== undefined) expect(status()).toBe(announced);
    const writes = patchSpy.mock.calls.length;
    // A later grab of the last shown column, moved and cancelled.
    const label = shownInDialog().at(-1)!;
    await grabAndMove(user, label, '{ArrowUp}');
    expect(drawn()).not.toBe(after);
    await user.keyboard('{Escape}');
    expect(drawn()).toBe(after);
    const total = after.split(',').length;
    expect(status()).toBe(say('listLayout.reorder.cancelled', { label, index: total, total }));
    expect(patchSpy).toHaveBeenCalledTimes(writes);
    expect(server.listLayouts).toEqual({ organizations: after.split(',') });
  });

  it('Restore default during a grab forgets the own layout the grab would have stored', async () => {
    const user = userEvent.setup();
    renderList({ organizations: ['status', 'vat'] });
    await openDialog(user);
    await grabAndMove(user, 'Status', '{ArrowDown}');
    expect(drawn()).toBe('name,vat,status');
    await user.click(restoreButton());
    expect(drawn()).toBe('name,status,vat');
    expect(restoreButton()).toHaveFocus();
    expect(status()).toBe(say('listLayout.announce.restored'));
    await waitFor(() => expect(server.listLayouts).toEqual({}));
    expect(layoutPatches().at(-1)).toEqual({ organizations: null });
    // The grab is over: Escape now closes the dialog and writes nothing more.
    const writes = patchSpy.mock.calls.length;
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(drawn()).toBe('name,status,vat');
    expect(patchSpy).toHaveBeenCalledTimes(writes);
  });

  it.each([
    ['its Close button', async (user: ReturnType<typeof userEvent.setup>) => user.click(closeButton())],
    [
      'Escape from another control',
      async (user: ReturnType<typeof userEvent.setup>) => {
        checkboxOf('VAT').focus();
        await user.keyboard('{Escape}');
      },
    ],
  ] as const)('closing the dialog by %s during a grab stores the move once', async (_case, close) => {
    const user = userEvent.setup();
    renderList();
    await openDialog(user);
    await grabAndMove(user, 'Status', '{ArrowDown}');
    await close(user);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(drawn()).toBe('name,vat,status');
    await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'vat', 'status'] }));
    expect(layoutPatches()).toEqual([{ organizations: ['name', 'vat', 'status'] }]);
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

  describe('under an applied saved view (FR-014, Q-15)', () => {
    it('draws the view, keeps a change in memory until the view goes, and never writes the own layout', async () => {
      const user = userEvent.setup();
      const { apply } = renderList({ organizations: ['status', 'vat'] });
      apply({ columns: ['city', 'vat'], ordered: false });
      expect(drawn()).toBe('name,vat,city');
      await openDialog(user);
      expect(within(dialog()).queryByRole('button', { name: say('listLayout.restore') })).toBeNull();
      expect(dialog()).toHaveTextContent(say('listLayout.viewInUse'));
      await user.click(checkboxOf('Status'));
      await user.click(arrowOf('Status', 'up', 'touch'));
      expect(drawn()).toBe('name,vat,status,city');
      // Another view applied drops that change; so does clearing it.
      apply({ columns: ['city', 'vat'], ordered: false });
      expect(drawn()).toBe('name,vat,city');
      await user.click(checkboxOf('Status'));
      apply(null);
      expect(drawn()).toBe('name,status,vat');
      expect(patchSpy).not.toHaveBeenCalled();
      expect(server.listLayouts).toEqual({ organizations: ['status', 'vat'] });
      // Positive control: with no view applied, the same gesture is the own layout's and is written.
      await user.click(checkboxOf('City'));
      await waitFor(() => expect(server.listLayouts).toEqual({ organizations: ['name', 'status', 'vat', 'city'] }));
    });

    it("clearing the view during a grab ends it, cancelled, and never stores the view's columns", async () => {
      const user = userEvent.setup();
      const { apply } = renderList({ organizations: ['status', 'vat'] });
      apply({ columns: ['city', 'vat', 'status'], ordered: true });
      await openDialog(user);
      await grabAndMove(user, 'Status', '{ArrowUp}');
      expect(drawn()).toBe('name,city,status,vat');
      apply(null);
      expect(drawn()).toBe('name,status,vat');
      expect(handleOf('Status')).toHaveAttribute('aria-pressed', 'false');
      expect(status()).toBe(say('listLayout.reorder.cancelled', { label: 'Status', index: 2, total: 3 }));
      // What would have been the drop picks the column up again; Escape lets it go.
      await user.keyboard(' {Escape}');
      expect(patchSpy).not.toHaveBeenCalled();
      expect(server.listLayouts).toEqual({ organizations: ['status', 'vat'] });
    });

    it('applying a view during a grab ends it, cancelled, and stores nothing', async () => {
      const user = userEvent.setup();
      const { apply } = renderList({ organizations: ['status', 'vat'] });
      await openDialog(user);
      await grabAndMove(user, 'Status', '{ArrowDown}');
      expect(drawn()).toBe('name,vat,status');
      apply({ columns: ['status', 'city'], ordered: true });
      expect(drawn()).toBe('name,status,city');
      expect(handleOf('Status')).toHaveAttribute('aria-pressed', 'false');
      await user.click(closeButton());
      expect(drawn()).toBe('name,status,city');
      expect(patchSpy).not.toHaveBeenCalled();
      expect(server.listLayouts).toEqual({ organizations: ['status', 'vat'] });
    });
  });

  it('axe finds nothing in the open dialog, with a column in each group', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole('button', { name: say('listLayout.button') }));
    await expectNoAxeViolations(document.body);
  });
});
