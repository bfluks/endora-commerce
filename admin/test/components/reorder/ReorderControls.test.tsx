import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReorderControls } from '@endora-commerce/admin-kit/components';
import { renderWithI18n } from '../../helpers/render-with-i18n';
import { shippedCoreBundle } from '../../helpers/core-bundle';

/**
 * Issue #1633 — the up/down controls of a server-backed reorder, extracted into
 * the kit. Their accessible names are `core` copy naming the row, in both
 * languages, and a reorder in flight leaves the buttons focusable
 * (`aria-disabled`) rather than `disabled`.
 */
describe('ReorderControls', () => {
  it('names the row in the accessible names and moves it', async () => {
    const onMove = vi.fn();
    renderWithI18n(
      <ReorderControls name="Won" isFirst={false} isLast={false} disabled={false} onMove={onMove} />,
      shippedCoreBundle('en'),
    );
    // [touch, pointer] pairs: both name the row, and both move it.
    for (const button of screen.getAllByRole('button', { name: 'Move Won up' })) await userEvent.click(button);
    for (const button of screen.getAllByRole('button', { name: 'Move Won down' })) await userEvent.click(button);
    expect(onMove.mock.calls).toEqual([[-1], [-1], [1], [1]]);
  });

  it('ships the Polish names', () => {
    renderWithI18n(
      <ReorderControls name="Wygrana" isFirst={false} isLast={false} disabled={false} onMove={vi.fn()} />,
      shippedCoreBundle('pl'),
      { language: 'pl' },
    );
    expect(screen.getAllByRole('button', { name: 'Przesuń „Wygrana” w górę' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Przesuń „Wygrana” w dół' })).toHaveLength(2);
  });

  it('the first row’s up and the last row’s down, on both pairs, keep focus and ignore the press', async () => {
    const onMove = vi.fn();
    renderWithI18n(
      <ReorderControls name="Only" isFirst isLast disabled={false} onMove={onMove} />,
      shippedCoreBundle('en'),
    );
    // The touch pair names the row too, so each name meets one button per pair.
    const buttons = [
      ...screen.getAllByRole('button', { name: 'Move Only up' }),
      ...screen.getAllByRole('button', { name: 'Move Only down' }),
    ];
    expect(buttons).toHaveLength(4);
    for (const button of buttons) {
      expect(button).not.toBeDisabled();
      expect(button).toHaveAttribute('aria-disabled', 'true');
      button.focus();
      await userEvent.keyboard('{Enter}');
      await userEvent.click(button);
      expect(button).toHaveFocus();
    }
    expect(onMove).not.toHaveBeenCalled();
  });

  it('keeps the buttons focusable but inert while a reorder is in flight', async () => {
    const onMove = vi.fn();
    renderWithI18n(
      <ReorderControls name="Won" isFirst={false} isLast={false} disabled onMove={onMove} />,
      shippedCoreBundle('en'),
    );
    for (const up of screen.getAllByRole('button', { name: 'Move Won up' })) {
      expect(up).not.toBeDisabled();
      expect(up).toHaveAttribute('aria-disabled', 'true');
      await userEvent.click(up);
    }
    expect(onMove).not.toHaveBeenCalled();
  });
});
