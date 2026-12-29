import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  RESOLVE_URL,
  renderRfqDetail,
  rfqPayloadWithLines,
  BUNDLE,
  type ExtraLine,
} from './rfq-reference-fixtures';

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

/**
 * The render spy: each line row draws its product picker once per render of that row, so the
 * picker's renders, by the line's key (its `id` is `rfq-modify-<key>-product`), are the rows'.
 * Spec 208 — a line's description (`rfq-modify-<key>-description`) and a separator's title
 * (`rfq-modify-<key>-title`) are counted the same way, by their field's renders.
 */
const pickerRenders = new Map<string, number>();
const fieldRenders = new Map<string, number>();
vi.mock('@endora-commerce/admin-kit/ui', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/ui')>('@endora-commerce/admin-kit/ui');
  const { createElement } = await import('react');
  const counted = <P extends { id?: string }>(Field: (props: P) => unknown) =>
    function CountedField(props: P) {
      const id = /^rfq-modify-(.+-(?:description|title))$/.exec(props.id ?? '')?.[1];
      if (id) fieldRenders.set(id, (fieldRenders.get(id) ?? 0) + 1);
      return createElement(Field as never, props as never);
    };
  return { ...actual, Input: counted(actual.Input as never), Textarea: counted(actual.Textarea as never) };
});
vi.mock('@endora-commerce/admin-kit/components', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/components')>(
    '@endora-commerce/admin-kit/components',
  );
  return {
    ...actual,
    CustomFieldValuesPanel: () => null,
    ProductPicker: (props: { id?: string }) => {
      const key = /^rfq-modify-(.+)-product$/.exec(props.id ?? '')?.[1];
      if (key) pickerRenders.set(key, (pickerRenders.get(key) ?? 0) + 1);
      return null;
    },
  };
});

/**
 * Issue #3700 — the editor draws a line's handle and menu (`LineGroupsEditor`'s slots) with its
 * row; their labels are composed while the row is drawn, so the handle's and the menu's renders, by
 * the line's name, are counted through the labels the screen hands the editor.
 */
const handleRenders = new Map<string, number>();
const menuRenders = new Map<string, number>();
vi.mock('../../../../packages/modules/quote_requests/src/admin/line-groups', async () => {
  const actual = await vi.importActual<typeof import('../../../../packages/modules/quote_requests/src/admin/line-groups')>(
    '../../../../packages/modules/quote_requests/src/admin/line-groups',
  );
  const { useMemo } = await import('react');
  const count = (map: Map<string, number>, name: string): void => {
    map.set(name, (map.get(name) ?? 0) + 1);
  };
  return {
    ...actual,
    useQuoteLineGroupLabels: () => {
      const labels = actual.useQuoteLineGroupLabels();
      return useMemo(
        () => ({
          ...labels,
          moveLine: (context: { name: string }) => {
            count(menuRenders, context.name);
            return labels.moveLine!(context);
          },
          reorder: {
            ...labels.reorder,
            itemHandle: (context: { name: string }) => {
              count(handleRenders, context.name);
              return labels.reorder.itemHandle(context);
            },
          },
        }),
        [labels],
      );
    },
  };
});

const { RfqDetail } = await import('../../../../packages/modules/quote_requests/src/admin/pages/RfqDetail');

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REFERENCE = { amount: 10, currency: 'PLN', capturedAt: '2026-10-01T10:00:00.000Z' };
const COUNT = 30;

/** Priced lines with a stored reference: the form opens with nothing left to ask for. */
function lines(): ExtraLine[] {
  return Array.from({ length: COUNT }, (_, i) => ({
    id: uuid(10000 + i),
    productId: uuid(20000 + i),
    productName: `Line ${i}`,
    quantity: i + 1,
    desiredUnitPrice: null,
    agreedUnitPrice: 9.5,
    referencePrice: REFERENCE,
  }));
}

function serve(payload: Record<string, unknown>): void {
  getSpy.mockImplementation((url: string) =>
    Promise.resolve(url.startsWith('/api/v1/admin/quote-requests/') ? { data: structuredClone(payload) } : { data: {} }),
  );
}

/** Two groups of lines, the rest ungrouped: the editor then draws handles and *Move to group* menus. */
function grouped(payload: Record<string, unknown>): Record<string, unknown> {
  const items = payload['items'] as Array<Record<string, unknown>>;
  return {
    ...payload,
    itemGroups: [
      { id: uuid(30001), name: 'Hall', position: 0 },
      { id: uuid(30002), name: 'Office', position: 1 },
    ],
    items: items.map((item, index) => ({
      ...item,
      groupId: index < 10 ? uuid(30001) : index < 20 ? uuid(30002) : null,
    })),
  };
}

/** The stored separators: two before lines 2 and 25, one in each group (when grouped), one at the end. */
function withSeparators(payload: Record<string, unknown>): Record<string, unknown> {
  const items = payload['items'] as Array<Record<string, unknown>>;
  const grouped = items.some((item) => item['groupId'] != null);
  const separator = (n: number, groupId: string | null, lineIndex: number) => ({
    id: uuid(40000 + n),
    title: `Section ${n}`,
    groupId,
    lineIndex,
    ordinal: 0,
  });
  return {
    ...payload,
    separators: grouped
      ? [separator(0, uuid(30001), 3), separator(1, uuid(30002), 4), separator(2, null, 2), separator(3, null, 5), separator(4, null, 10)]
      : [separator(0, null, 2), separator(1, null, 5), separator(2, null, 12), separator(3, null, 25), separator(4, null, 30)],
  };
}

/** A line's row: in spec 208's table, the row named by the line. */
function row(index: number): HTMLElement {
  return screen.getByRole('row', { name: `Line ${index}` });
}

const separatorKey = (n: number): string => `sep:${uuid(40000 + n)}`;

async function openedForm(payload: Record<string, unknown>): Promise<void> {
  serve(payload);
  renderRfqDetail(RfqDetail, 'en', BUNDLE, { search: '?tab=modify', strict: false });
  await waitFor(() => expect(pickerRenders.size).toBe(COUNT));
  // Let whatever the opening still settles (the sidebar's reads, the status region) land first.
  await new Promise((resolve) => setTimeout(resolve, 50));
  pickerRenders.clear();
  fieldRenders.clear();
  handleRenders.clear();
  menuRenders.clear();
}

/** The descriptions and separator titles drawn since the last clear, other than `except`. */
function otherFieldsRendered(except: string | null): string[] {
  return [...fieldRenders.keys()].filter((key) => key !== except);
}

/** The lines whose handle or menu was drawn since the last clear, other than line `except`. */
function otherMoveControlsDrawn(except: number | null): string[] {
  const own = except === null ? null : `Line ${except}`;
  return [...new Set([...handleRenders.keys(), ...menuRenders.keys()])].filter((name) => name !== own);
}

/** Line `index`'s handle and menu were drawn since the last clear. */
function ownMoveControlsDrawn(index: number): boolean {
  return (handleRenders.get(`Line ${index}`) ?? 0) > 0 && (menuRenders.get(`Line ${index}`) ?? 0) > 0;
}

/** The rows drawn since the last clear, other than `except`. */
function otherRowsRendered(except: number | null): string[] {
  const own = except === null ? null : uuid(10000 + except);
  return [...pickerRenders.keys()].filter((key) => key !== own);
}

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
  postSpy.mockImplementation((url: string) => Promise.resolve(url === RESOLVE_URL ? { data: [] } : { data: {} }));
  pickerRenders.clear();
  fieldRenders.clear();
  handleRenders.clear();
  menuRenders.clear();
});

/**
 * Issue #3700 — on the edit form every keystroke re-rendered every line row: 94–120 ms a key at
 * 1,000 lines. Typing in one line now draws that line alone, and typing in the request's terms
 * (the note, the validity days) draws no line at all.
 */
describe.each([
  ['ungrouped', (payload: Record<string, unknown>) => withSeparators(payload)],
  ['grouped', (payload: Record<string, unknown>) => withSeparators(grouped(payload))],
])('RfqDetail Modify — a keystroke re-renders only what it changed (%s lines, with separators)', (_label, shape) => {
  it('typing in one line’s quantity re-renders that line and no other', async () => {
    await openedForm(shape(rfqPayloadWithLines(lines())));
    const user = userEvent.setup();
    const quantity = within(row(5)).getByRole('spinbutton', { name: 'rfq.detail.modify.quantity Line 5' });
    await user.type(quantity, '7');
    expect(quantity).toHaveValue(67);
    expect(pickerRenders.get(uuid(10005)) ?? 0).toBeGreaterThan(0);
    expect(otherRowsRendered(5)).toEqual([]);
    expect(otherMoveControlsDrawn(5)).toEqual([]);
    expect(ownMoveControlsDrawn(5)).toBe(true);
    expect(otherFieldsRendered(null)).toEqual([]);
  });

  it('typing in one line’s agreed price re-renders that line and no other', async () => {
    await openedForm(shape(rfqPayloadWithLines(lines())));
    const user = userEvent.setup();
    const agreed = within(row(12)).getByRole('spinbutton', { name: 'rfq.detail.modify.agreedUnitPrice Line 12' });
    await user.type(agreed, '5');
    // The field opens with the stored 9.5 as `9.50` (four places at most, at least two).
    expect(agreed).toHaveValue(9.505);
    expect(otherRowsRendered(12)).toEqual([]);
    expect(otherMoveControlsDrawn(12)).toEqual([]);
    expect(ownMoveControlsDrawn(12)).toBe(true);
    expect(otherFieldsRendered(null)).toEqual([]);
  });

  it('typing in one line’s description re-renders that line and no other', async () => {
    await openedForm(shape(rfqPayloadWithLines(lines())));
    const user = userEvent.setup();
    const description = document.getElementById(`rfq-modify-${uuid(10007)}-description`) as HTMLTextAreaElement;
    await user.type(description, 'Mat');
    expect(description).toHaveValue('Mat');
    expect(fieldRenders.get(`${uuid(10007)}-description`) ?? 0).toBeGreaterThan(0);
    expect(otherFieldsRendered(`${uuid(10007)}-description`)).toEqual([]);
    expect(otherRowsRendered(7)).toEqual([]);
    expect(otherMoveControlsDrawn(7)).toEqual([]);
    expect(ownMoveControlsDrawn(7)).toBe(true);
  });

  it('typing in a separator’s title re-renders that separator and no line', async () => {
    await openedForm(shape(rfqPayloadWithLines(lines())));
    const user = userEvent.setup();
    const title = document.getElementById(`rfq-modify-${separatorKey(1)}-title`) as HTMLInputElement;
    expect(title).toHaveValue('Section 1');
    await user.type(title, 'b');
    expect(title).toHaveValue('Section 1b');
    expect(fieldRenders.get(`${separatorKey(1)}-title`) ?? 0).toBeGreaterThan(0);
    expect(otherFieldsRendered(`${separatorKey(1)}-title`)).toEqual([]);
    expect(otherRowsRendered(null)).toEqual([]);
    expect(otherMoveControlsDrawn(null)).toEqual([]);
  });

  it('a keystroke in a line of a group that holds a separator re-renders that line alone, and its section total follows', async () => {
    await openedForm(shape(rfqPayloadWithLines(lines())));
    const user = userEvent.setup();
    // Line 3: in the first group when grouped (its separator before the group's fourth line), else
    // between two separators of the ungrouped run.
    const quantity = within(row(3)).getByRole('spinbutton', { name: 'rfq.detail.modify.quantity Line 3' });
    await user.clear(quantity);
    await user.type(quantity, '10');
    expect(quantity).toHaveValue(10);
    expect(otherRowsRendered(3)).toEqual([]);
    expect(otherMoveControlsDrawn(3)).toEqual([]);
    expect(ownMoveControlsDrawn(3)).toBe(true);
    expect(otherFieldsRendered(null)).toEqual([]);
    // The line total follows the keystroke: 10 × 9.50.
    expect(within(row(3)).getByText(/95\.00/)).toBeInTheDocument();
  });

  it('typing in the header note re-renders no line', async () => {
    await openedForm(shape(rfqPayloadWithLines(lines())));
    const user = userEvent.setup();
    const note = document.getElementById('modify-note') as HTMLTextAreaElement;
    await user.type(note, 'Rabat');
    expect(note).toHaveValue('Rabat');
    expect(otherRowsRendered(null)).toEqual([]);
    expect(otherMoveControlsDrawn(null)).toEqual([]);
    expect(otherFieldsRendered(null)).toEqual([]);
  });

  it('typing in the validity days re-renders no line', async () => {
    await openedForm(shape(rfqPayloadWithLines(lines())));
    const user = userEvent.setup();
    const days = document.getElementById('modify-expires-in-days') as HTMLInputElement;
    await user.type(days, '14');
    expect(days).toHaveValue(14);
    expect(otherRowsRendered(null)).toEqual([]);
    expect(otherMoveControlsDrawn(null)).toEqual([]);
    expect(otherFieldsRendered(null)).toEqual([]);
  });
});
