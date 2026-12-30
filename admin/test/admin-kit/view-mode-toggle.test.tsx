import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ViewModeToggle } from '@endora-commerce/admin-kit/components';
import { renderWithI18n } from '../helpers/render-with-i18n';
import { shippedCoreBundle } from '../helpers/core-bundle';

/**
 * The *List / Board / Calendar* switch (`specs/226-department-tasks/` research
 * R10, T208). Tasks offers the third view; every other caller — CRM's lists —
 * names no modes and must keep offering list and board only, or CRM would show
 * a calendar it cannot draw.
 */

const EN = shippedCoreBundle('en');
const core = (key: string): string => EN.core![key]!;

function buttons(): string[] {
  const group = screen.getByRole('group', { name: core('common.viewMode.label') });
  return within(group)
    .getAllByRole('button')
    .map((button) => button.textContent ?? '');
}

describe('ViewModeToggle', () => {
  it('offers the three views it is given, and switches to the calendar', async () => {
    const onChange = vi.fn();
    renderWithI18n(<ViewModeToggle mode="list" modes={['list', 'board', 'calendar']} onChange={onChange} />, EN);
    expect(buttons()).toEqual([
      core('common.viewMode.list'),
      core('common.viewMode.board'),
      core('common.viewMode.calendar'),
    ]);
    await userEvent.click(screen.getByRole('button', { name: core('common.viewMode.calendar') }));
    expect(onChange).toHaveBeenCalledWith('calendar');
  });

  it('offers list and board only when no modes are named, as on CRM', () => {
    renderWithI18n(<ViewModeToggle mode="board" onChange={vi.fn()} />, EN);
    expect(buttons()).toEqual([core('common.viewMode.list'), core('common.viewMode.board')]);
  });
});
