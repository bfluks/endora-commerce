import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Combobox, type ComboboxOption } from '@endora-commerce/admin-kit/ui';
import { renderWithI18n } from '../helpers/render-with-i18n';
import { shippedCoreBundle } from '../helpers/core-bundle';

/**
 * `specs/208-quote-line-editing/` (sixth review round; WCAG 2.4.11, 2.1.1) — an open list that
 * scrolls is not a stop of its own in the tab order, and the list closes whenever the focus leaves
 * the component, by whatever route.
 *
 * In Chromium a scroller with no `tabindex` is keyboard-focusable: Tab from the input put the focus
 * on the list (inside the component, so the input's blur kept it open), and the next Tab moved on
 * while the list stayed open over the focused control. jsdom has no focusable scrollers, so this
 * file pins the two causes; the Chromium measurement is in tasks.md.
 */

const EN = shippedCoreBundle('en');

const MANY: ComboboxOption<string>[] = Array.from({ length: 30 }, (_, index) => ({
  value: `v${index}`,
  label: `Option ${index}`,
}));

function renderField(): void {
  renderWithI18n(
    <>
      <button type="button">Before</button>
      <Combobox options={MANY} value={null} onChange={vi.fn()} ariaLabel="Pick one" />
      <button type="button">After</button>
    </>,
    EN,
  );
}

describe('Combobox — the focus leaving an open list', () => {
  it('keeps the list out of the tab order, and a press on it keeps the focus in the input', async () => {
    renderField();
    await userEvent.setup().click(screen.getByRole('combobox', { name: 'Pick one' }));
    const list = screen.getByRole('listbox');
    expect(list).toHaveAttribute('tabindex', '-1');
    // A press on the list itself (its scrollbar) does not move the focus off the input.
    expect(fireEvent.mouseDown(list)).toBe(false);
  });

  it('closes when the focus leaves from the list itself, as after a press on its scrollbar', async () => {
    renderField();
    await userEvent.setup().click(screen.getByRole('combobox', { name: 'Pick one' }));
    const list = screen.getByRole('listbox');
    // Chromium focuses a scroller pressed on its scrollbar; jsdom only an element with a tabindex.
    if (!list.hasAttribute('tabindex')) list.setAttribute('tabindex', '-1');
    act(() => list.focus());
    expect(list).toHaveFocus();
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    act(() => screen.getByRole('button', { name: 'After' }).focus());
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes on Tab and on Shift+Tab from the input, the focus on the next or previous control', async () => {
    renderField();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Pick one' }));
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.click(screen.getByRole('combobox', { name: 'Pick one' }));
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Before' })).toHaveFocus();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('stays open while the list is scrolled by wheel or touch', async () => {
    renderField();
    await userEvent.setup().click(screen.getByRole('combobox', { name: 'Pick one' }));
    const list = screen.getByRole('listbox');
    fireEvent.wheel(list, { deltaY: 120 });
    fireEvent.touchStart(list);
    fireEvent.scroll(list, { target: { scrollTop: 120 } });
    fireEvent.touchEnd(list);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Pick one' })).toHaveFocus();
  });
});
