import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TouchReorderButtons } from '@endora-commerce/admin-kit/components';
import { renderWithI18n, passthroughBundle } from '../helpers/render-with-i18n';
import { shippedCoreBundle } from '../helpers/core-bundle';

const bundle = passthroughBundle('core', [
  'reorder.moveUp',
  'reorder.moveDown',
  'reorder.groupLabel',
]);

describe('TouchReorderButtons', () => {
  it('invokes move handlers; an end stays focusable, keeps focus and ignores the press', async () => {
    const user = userEvent.setup();
    const onMoveUp = vi.fn();
    const onMoveDown = vi.fn();
    renderWithI18n(
      <TouchReorderButtons
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
        disableUp
        disableDown={false}
      />,
      bundle,
    );
    const up = screen.getByRole('button', { name: 'reorder.moveUp' });
    const down = screen.getByRole('button', { name: 'reorder.moveDown' });
    // `aria-disabled`, not `disabled`: a row that reached the edge under focus keeps it.
    expect(up).toHaveAttribute('aria-disabled', 'true');
    expect(up).not.toBeDisabled();
    expect(down).not.toHaveAttribute('aria-disabled');
    up.focus();
    await user.click(up);
    await user.keyboard('{Enter}');
    expect(up).toHaveFocus();
    expect(onMoveUp).not.toHaveBeenCalled();
    // Positive control: the live button moves.
    await user.click(down);
    expect(onMoveDown).toHaveBeenCalledOnce();
  });

  it('while a reorder is in flight both buttons keep focus and ignore the press', async () => {
    const user = userEvent.setup();
    const onMoveUp = vi.fn();
    const onMoveDown = vi.fn();
    renderWithI18n(<TouchReorderButtons onMoveUp={onMoveUp} onMoveDown={onMoveDown} disabled />, bundle);
    for (const name of ['reorder.moveUp', 'reorder.moveDown']) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      button.focus();
      await user.keyboard('{Enter}');
      expect(button).toHaveFocus();
    }
    expect(onMoveUp).not.toHaveBeenCalled();
    expect(onMoveDown).not.toHaveBeenCalled();
  });

  it.each(['en', 'pl'] as const)(
    'names the row it moves when given a name (%s), and keeps the bare names without one',
    (language) => {
      const copy = shippedCoreBundle(language).core!;
      const named = (key: string): string => copy[key]!.replace('{name}', 'Paid');
      const labels = (): (string | null)[] => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
      const view = renderWithI18n(
        <TouchReorderButtons name="Paid" onMoveUp={vi.fn()} onMoveDown={vi.fn()} />,
        shippedCoreBundle(language),
        { language },
      );
      expect(labels()).toEqual([named('reorder.moveRowUp'), named('reorder.moveRowDown')]);
      view.unmount();
      renderWithI18n(<TouchReorderButtons onMoveUp={vi.fn()} onMoveDown={vi.fn()} />, shippedCoreBundle(language), {
        language,
      });
      expect(labels()).toEqual([copy['reorder.moveUp'], copy['reorder.moveDown']]);
    },
  );
});
