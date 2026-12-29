import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ConfirmDialog,
  ResponsiveTable,
  type ResponsiveColumn,
  RowActionMenu,
  RowActionMenuItem,
  RowActionMenuSeparator,
} from '@endora-commerce/admin-kit/components';
import { renderWithI18n } from '../helpers/render-with-i18n';

/**
 * The defect this pins: a row menu positioned with `absolute` lives inside the
 * table, and `.b2b-table-scroll` sets `overflow-x: auto`. An overflow container
 * clips its absolutely-positioned descendants, so the menu was drawn inside the
 * table and cut off — exactly what the feeds list did.
 *
 * The fix is structural, not cosmetic: the menu content has to leave the
 * scrolling subtree entirely. Asserting *where in the DOM the panel lands* is
 * what makes the test survive a restyle — a snapshot of classes would not.
 */

interface Row {
  id: string;
  name: string;
}

const columns: ResponsiveColumn<Row>[] = [
  { id: 'name', header: 'Name', primary: true, render: (row) => row.name },
];

const rows: Row[] = [{ id: '1', name: 'Alpha' }];

function TableWithMenu(): React.ReactNode {
  return (
    <ResponsiveTable
      columns={columns}
      data={rows}
      keyExtractor={(r) => r.id}
      renderActions={() => (
        <RowActionMenu label="Row actions">
          <RowActionMenuItem onSelect={() => undefined}>Open</RowActionMenuItem>
          <RowActionMenuSeparator />
          <RowActionMenuItem destructive onSelect={() => undefined}>
            Delete
          </RowActionMenuItem>
        </RowActionMenu>
      )}
    />
  );
}

describe('RowActionMenu', () => {
  it('renders its panel outside the table’s overflow container', async () => {
    const user = userEvent.setup();
    const { container } = render(<TableWithMenu />);

    await user.click(screen.getByRole('button', { name: 'Row actions' }));

    const menu = await screen.findByRole('menu');
    expect(menu).toBeInTheDocument();

    // The panel must not be a descendant of the scrolling wrapper, or the
    // browser clips it however it is styled.
    const scroller = container.querySelector('.b2b-table-scroll');
    expect(scroller).not.toBeNull();
    expect(scroller!.contains(menu)).toBe(false);

    // Nor of the table itself — a cell is a formatting context of its own.
    const table = container.querySelector('table');
    expect(table?.contains(menu) ?? false).toBe(false);
  });

  it('opens and closes from the keyboard, and marks the trigger’s state', async () => {
    const user = userEvent.setup();
    render(<TableWithMenu />);

    const trigger = screen.getByRole('button', { name: 'Row actions' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    trigger.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    // Escape returns focus to the trigger — the operator never loses their place.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('runs the item that was chosen, and only that one', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    render(
      <RowActionMenu label="Row actions">
        <RowActionMenuItem onSelect={() => opened.push('open')}>Open</RowActionMenuItem>
        <RowActionMenuItem onSelect={() => opened.push('delete')} destructive>
          Delete
        </RowActionMenuItem>
      </RowActionMenu>,
    );

    await user.click(screen.getByRole('button', { name: 'Row actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));

    expect(opened).toEqual(['delete']);
  });

  it('never fires a disabled item', async () => {
    const user = userEvent.setup();
    let fired = false;
    render(
      <RowActionMenu label="Row actions">
        <RowActionMenuItem disabled onSelect={() => (fired = true)}>
          Delete
        </RowActionMenuItem>
      </RowActionMenu>,
    );

    await user.click(screen.getByRole('button', { name: 'Row actions' }));
    const item = await screen.findByRole('menuitem', { name: 'Delete' });
    await user.click(item);

    expect(fired).toBe(false);
  });
});

/**
 * `specs/181-guest-complaints/` design review A-1: an item that opens a dialog. Radix
 * gives focus back to the trigger after the menu has closed, in a timer queued at unmount
 * — after the dialog has already taken focus — so the dialog lost its focus to a control
 * behind its scrim. The menu now runs the item's action from `onCloseAutoFocus`, once it
 * has let go of focus.
 */
function MenuOpeningADialog(): React.ReactNode {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <RowActionMenu label="Row actions">
        <RowActionMenuItem destructive onSelect={() => setAsking(true)}>
          Erase
        </RowActionMenuItem>
      </RowActionMenu>
      {asking ? (
        <ConfirmDialog destructive message="Erase it?" confirmLabel="Erase now" cancelLabel="Keep it" onConfirm={() => setAsking(false)} onCancel={() => setAsking(false)} />
      ) : null}
    </>
  );
}

const flushTimers = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

describe('RowActionMenu — an item that opens a dialog (181 A-1)', () => {
  it('leaves focus in the dialog, on Cancel for a destructive question, and gives it back to the trigger', async () => {
    const user = userEvent.setup();
    renderWithI18n(<MenuOpeningADialog />, { core: {} });
    const trigger = screen.getByRole('button', { name: 'Row actions' });

    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu');
    await user.keyboard('{Enter}');
    await flushTimers();

    const dialog = await screen.findByRole('dialog');
    const cancel = screen.getByRole('button', { name: 'Keep it' });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(dialog.contains(document.activeElement)).toBe(true);
    // Enter answers the question, not the menu behind the scrim.
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    await flushTimers();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('still returns focus to the trigger when the menu closes with no item chosen', async () => {
    const user = userEvent.setup();
    renderWithI18n(<MenuOpeningADialog />, { core: {} });
    const trigger = screen.getByRole('button', { name: 'Row actions' });
    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    await flushTimers();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe('RowActionMenu — a labelled trigger (181 design review F-21)', () => {
  it('shows its label as the button’s text when asked, the text being the accessible name', () => {
    render(
      <RowActionMenu label="Guest data" showLabel>
        <RowActionMenuItem onSelect={() => undefined}>Open</RowActionMenuItem>
      </RowActionMenu>,
    );
    const trigger = screen.getByRole('button', { name: 'Guest data' });
    expect(trigger).toHaveTextContent('Guest data');
    expect(trigger).not.toHaveAttribute('aria-label');
  });
});

describe('RowActionMenu — touch target (#1567, Fitts)', () => {
  // jsdom lays nothing out, so the hit area is pinned by its rule: the 32 px
  // chrome stays, and on a coarse pointer a transparent pseudo-element centred on
  // the button grows the target to 44 × 44 (`.claude/skills/ux-laws/SKILL.md` §Fitts).
  it('keeps the 32 px icon trigger and grows its hit area to 44 × 44 on a coarse pointer', () => {
    render(
      <RowActionMenu label="Row actions">
        <RowActionMenuItem onSelect={() => undefined}>Open</RowActionMenuItem>
      </RowActionMenu>,
    );
    const cls = screen.getByRole('button', { name: 'Row actions' }).className;
    expect(cls).toContain('h-8');
    expect(cls).toContain('w-8');
    expect(cls).toContain('relative');
    expect(cls).toContain("pointer-coarse:before:content-['']");
    expect(cls).toContain('pointer-coarse:before:absolute');
    expect(cls).toContain('pointer-coarse:before:-inset-1.5');
  });
});

/**
 * Spec 208 (fifth review round). A non-modal menu (`modal={false}`) used to put a transparent
 * `fixed inset-0` layer over the page while open: it was a hand-rolled overlay, it took the wheel
 * and touch scroll of an inner scroller, and after a right or middle press (no `click`) it stayed
 * a second and swallowed the next left click. Now nothing covers the page: capture listeners on
 * the document take the first press outside, and only it.
 */
describe('RowActionMenu — non-modal outside press (208, no overlay)', () => {
  function Page(props: { onOutside: () => void; onItem?: () => void; modal?: boolean; disabled?: boolean }): React.ReactNode {
    return (
      <div>
        <button type="button" onClick={props.onOutside} onMouseDown={props.onOutside}>
          Outside
        </button>
        <input aria-label="Field" />
        <RowActionMenu label="Actions for Alpha" modal={props.modal ?? false} disabled={props.disabled ?? false}>
          <RowActionMenuItem onSelect={props.onItem}>Edit</RowActionMenuItem>
        </RowActionMenu>
      </div>
    );
  }
  const press = (target: Element, init: { button?: number; pointerType?: string; click?: boolean }): boolean => {
    const button = init.button ?? 0;
    const common = { pointerId: 1, button, pointerType: init.pointerType ?? 'mouse' };
    const down = fireEvent.pointerDown(target, common);
    fireEvent.mouseDown(target, { button });
    fireEvent.pointerUp(target, common);
    fireEvent.mouseUp(target, { button });
    if (init.click ?? button === 0) fireEvent.click(target, { button });
    else if (button === 1) fireEvent(target, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button }));
    return down;
  };
  const open = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
    const trigger = screen.getByRole('button', { name: 'Actions for Alpha' });
    await user.click(trigger);
    await screen.findByRole('menu');
    return trigger;
  };
  const covering = (): Element[] =>
    Array.from(document.querySelectorAll('.fixed.inset-0, [data-row-action-menu-shield]'));

  it('covers nothing while open: no layer, no scroll lock, no pointer lock', async () => {
    const user = userEvent.setup();
    render(<Page onOutside={() => {}} />);
    await open(user);
    expect(covering()).toEqual([]);
    expect(document.body).not.toHaveAttribute('data-scroll-locked');
    expect(document.body.style.pointerEvents).not.toBe('none');
    // A wheel over the page is the page's: nothing cancels it.
    expect(fireEvent.wheel(screen.getByRole('button', { name: 'Outside' }), { deltaY: 100 })).toBe(true);
  });

  it.each([
    ['mouse', 0],
    ['touch', 0],
    ['pen', 0],
    ['mouse', 1],
    ['mouse', 2],
  ])('the first %s press (button %i) outside only closes the menu and returns focus; the next one works', async (pointerType, button) => {
    const user = userEvent.setup();
    let outside = 0;
    render(<Page onOutside={() => (outside += 1)} />);
    const trigger = await open(user);
    const target = screen.getByRole('button', { name: 'Outside' });
    expect(press(target, { pointerType, button })).toBe(false);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(outside).toBe(0);
    // 50 ms later, with no click of the first press ever arriving: the next press is the page's.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(press(target, { pointerType: 'mouse' })).toBe(true);
    expect(outside).toBe(2);
  });

  it('a press on the trigger closes the menu without reopening it; a touch scroll (pointercancel) ends the press', async () => {
    const user = userEvent.setup();
    let outside = 0;
    render(<Page onOutside={() => (outside += 1)} />);
    const trigger = await open(user);
    press(trigger, {});
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await open(user);
    const target = screen.getByRole('button', { name: 'Outside' });
    fireEvent.pointerDown(target, { pointerId: 2, pointerType: 'touch' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.pointerCancel(target, { pointerId: 2, pointerType: 'touch' });
    fireEvent.click(target);
    expect(outside).toBe(1);
  });

  it('a press on a field does not focus it; keeps Escape and the deferred item action', async () => {
    const user = userEvent.setup();
    let item = 0;
    render(<Page onOutside={() => {}} onItem={() => (item += 1)} />);
    const trigger = await open(user);
    const field = screen.getByRole('textbox', { name: 'Field' });
    // Cancelled before the page sees it: no focus moves to the field, no text selection starts.
    expect(fireEvent.pointerDown(field, { pointerId: 3, pointerType: 'mouse' })).toBe(false);
    expect(fireEvent.mouseDown(field)).toBe(false);
    fireEvent.pointerUp(field, { pointerId: 3, pointerType: 'mouse' });
    fireEvent.click(field);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(trigger);
    await open(user);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await open(user);
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    await waitFor(() => expect(item).toBe(1));
    expect(document.activeElement).toBe(trigger);
  });

  it('leaves no document listener behind: after a press, on unmount while open, and while modal', async () => {
    const user = userEvent.setup();
    // Capture listeners still registered on the document, by type (a `once` one removes itself).
    const live = new Map<string, Set<unknown>>();
    const add = document.addEventListener.bind(document);
    const remove = document.removeEventListener.bind(document);
    const isCapture = (options: unknown): boolean =>
      options === true || (typeof options === 'object' && options !== null && (options as { capture?: boolean }).capture === true);
    const isOnce = (options: unknown): boolean =>
      typeof options === 'object' && options !== null && (options as { once?: boolean }).once === true;
    const spyAdd = vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
      if (isCapture(options) && !isOnce(options)) live.set(type, (live.get(type) ?? new Set()).add(listener));
      add(type, listener, options);
    });
    const spyRemove = vi.spyOn(document, 'removeEventListener').mockImplementation((type, listener, options) => {
      if (isCapture(options)) live.get(type)?.delete(listener);
      remove(type, listener, options);
    });
    try {
      const view = render(<Page onOutside={() => {}} />);
      await open(user);
      press(screen.getByRole('button', { name: 'Outside' }), {});
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await open(user);
      view.unmount();
      // Unmounted in the middle of the press that closed it.
      const again = render(<Page onOutside={() => {}} />);
      await open(user);
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }), { pointerId: 4, pointerType: 'mouse' });
      again.unmount();
      for (const type of ['pointerdown', 'pointerup', 'click', 'auxclick', 'mousedown', 'contextmenu']) {
        expect([type, live.get(type)?.size ?? 0]).toEqual([type, 0]);
      }
    } finally {
      spyAdd.mockRestore();
      spyRemove.mockRestore();
    }
  });

  it('the default modal menu is unchanged: it locks the pointer and adds no capture listener', async () => {
    const user = userEvent.setup();
    const spyAdd = vi.spyOn(document, 'addEventListener');
    try {
      render(<Page onOutside={() => {}} modal />);
      await open(user);
      expect(document.body.style.pointerEvents).toBe('none');
      expect(spyAdd.mock.calls.filter(([type, , options]) => type === 'pointerdown' && options === true)).toEqual([]);
      await user.keyboard('{Escape}');
    } finally {
      spyAdd.mockRestore();
    }
  });
});
