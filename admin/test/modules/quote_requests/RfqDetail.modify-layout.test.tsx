import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { installGet, renderRfqDetail } from './rfq-reference-fixtures';

/**
 * Issue #2002 — the Modify tab's line grid overflowed its card: its seven column tracks switched on
 * at the viewport's `md:` breakpoint while the card is narrower than the viewport by the navigation
 * and the sidebar zone, and nothing contained the overflow.
 *
 * Since spec 208 (contracts/admin-ui.md §2a) the lines are the read view's table: configured
 * attribute columns make it as wide as it needs, so it no longer has to fit. It scrolls sideways
 * inside its own container instead (`LineTableScroll`), which is what keeps the card from
 * overflowing, with the product sticky on the left and the column heads always shown. jsdom lays
 * nothing out, so this file holds the structure; the measured check (no page overflow at 1100 px
 * with four attribute columns and at 390 px) is the Chromium run reported on the change.
 */

const getSpy = vi.fn();
const postSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>(
    '@endora-commerce/admin-kit/lib',
  );
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: (...args: unknown[]) => postSpy(...args),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock('@endora-commerce/admin-kit/components', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/components')>(
    '@endora-commerce/admin-kit/components',
  );
  return {
    ...actual,
    CustomFieldValuesPanel: () => null,
    ProductPicker: (props: { ariaLabel?: string }) => (
      <button type="button" aria-label={props.ariaLabel}>
        picker
      </button>
    ),
  };
});

const { RfqDetail } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqDetail');

async function openModify(): Promise<HTMLElement> {
  installGet(getSpy, {}, 'reject', postSpy);
  renderRfqDetail(RfqDetail);
  await userEvent.click(await screen.findByRole('tab', { name: /rfq\.detail\.tabs\.modify/ }));
  return screen.findByTestId('rfq-modify-panel');
}

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
});

describe('RfqDetail Modify — the line table cannot push its card (issue #2002)', () => {
  it('puts the table in its own horizontal scroll container, with nothing in between', async () => {
    const panel = await openModify();
    const line = within(panel).getByRole('row', { name: 'Widget (Blue)' });
    const table = line.closest('table')!;
    // The measured container of the read view: a second wrapper would scroll instead, and the
    // sticky product cell would stick to it.
    expect(table.parentElement!.className).toMatch(/(^|\s)overflow-x-auto(\s|$)/);
    expect(table.parentElement!.className).toContain('group/lines-scroll');
    expect(within(panel).getAllByRole('table').filter((candidate) => candidate.closest('.overflow-x-auto') === table.parentElement)).toEqual([table]);
  });

  it('heads every cell of a line with a column header, whatever the width', async () => {
    const panel = await openModify();
    const line = within(panel).getByRole('row', { name: 'Widget (Blue)' });
    const heads = within(line.closest('table')!.querySelector('thead')!).getAllByRole('columnheader');
    expect(line.children).toHaveLength(heads.length);
    // The product cell heads its row, so a screen reader names each figure by the line.
    expect(line.children[0]!.tagName).toBe('TH');
    expect(line.children[0]).toHaveAttribute('scope', 'row');
  });
});
