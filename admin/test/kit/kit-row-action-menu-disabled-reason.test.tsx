import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DetailHeaderActions, RowActionMenuItem } from '@endora-commerce/admin-kit/components';
import { renderWithI18n } from '../helpers/render-with-i18n';
import { shippedCoreBundle } from '../helpers/core-bundle';
import { expectNoAxeViolations } from '../helpers/axe';

/**
 * `specs/193-product-visibility-rules/` FR-102 — a menu entry that is unavailable **and says
 * why**: `RowActionMenuItem`'s `disabledReason`.
 *
 * A Radix `disabled` item is skipped by the arrow keys and takes no pointer, so a reason attached
 * to it reaches nobody using a keyboard or a screen reader (WCAG 2.1.1). An entry given a
 * `disabledReason` stays in the menu's arrow-key order, is announced as unavailable
 * (`aria-disabled`), carries the reason as its description and shows it as a second line, and
 * does nothing when chosen — the menu stays open on it. Its name is its label alone.
 */

const EN = shippedCoreBundle('en');
const MORE = EN.core!['common.action.more']!;
const REASON = 'Your role cannot do this. Ask an administrator.';

function Header(props: { onBlock?: () => void; onImpersonate?: () => void; onDelete?: () => void }): React.ReactNode {
  return (
    <DetailHeaderActions primary={null}>
      <RowActionMenuItem onSelect={props.onBlock}>Block</RowActionMenuItem>
      <RowActionMenuItem disabledReason={REASON} onSelect={props.onImpersonate}>
        Impersonate
      </RowActionMenuItem>
      <RowActionMenuItem onSelect={props.onDelete}>Delete</RowActionMenuItem>
    </DetailHeaderActions>
  );
}

async function openMenu(): Promise<HTMLElement> {
  await userEvent.click(screen.getByRole('button', { name: MORE }));
  return screen.findByRole('menu');
}

describe('RowActionMenuItem — disabledReason (FR-102)', () => {
  it('is reachable with the arrow keys, announced unavailable, named by its label and described by the reason', async () => {
    renderWithI18n(<Header />, EN);
    const menu = await openMenu();
    const entry = within(menu).getByRole('menuitem', { name: 'Impersonate' });

    expect(entry).toHaveAttribute('aria-disabled', 'true');
    expect(entry).toHaveAccessibleDescription(REASON);
    // The reason is on screen while the menu is open, not only to a screen reader.
    expect(within(entry).getByText(REASON)).toBeVisible();

    // Focus walks onto it from the entry before it, and on past it.
    const focused: Array<Element | null> = [];
    for (let i = 0; i < 3; i += 1) {
      await userEvent.keyboard('{ArrowDown}');
      focused.push(document.activeElement);
    }
    expect(focused).toContain(entry);
    expect(focused).toContain(within(menu).getByRole('menuitem', { name: 'Delete' }));
  });

  it('does nothing when chosen by keyboard or pointer, and the menu stays open on it', async () => {
    const onImpersonate = vi.fn();
    renderWithI18n(<Header onImpersonate={onImpersonate} />, EN);
    const menu = await openMenu();
    const entry = within(menu).getByRole('menuitem', { name: 'Impersonate' });

    await userEvent.click(entry);
    entry.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');

    expect(onImpersonate).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBe(menu);
  });

  it('leaves the other entries live', async () => {
    const onDelete = vi.fn();
    renderWithI18n(<Header onDelete={onDelete} />, EN);
    const menu = await openMenu();
    expect(within(menu).getByRole('menuitem', { name: 'Delete' })).not.toHaveAttribute('aria-disabled');
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    await vi.waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
  });

  it('has no axe violations in the open menu', async () => {
    renderWithI18n(<Header />, EN);
    // The menu itself: Radix hides the page behind it and adds focus guards there while it is open.
    await expectNoAxeViolations(await openMenu());
  });
});
