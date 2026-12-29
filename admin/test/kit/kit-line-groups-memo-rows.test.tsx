import { StrictMode, useCallback, useMemo, useState, type ReactElement } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  LineGroupsEditor,
  type GroupedReorderLabels,
  type LineGroupsEditorGroup,
  type LineGroupsEditorLabels,
  type LineGroupsEditorLineSlots,
} from '@endora-commerce/admin-kit/components';

/**
 * Issue #3700 (`specs/208-quote-line-editing/` contracts/admin-ui.md §2a) — in table layout each of
 * `LineGroupsEditor`'s line rows is a memoised component. With a `renderLine` that keeps its
 * identity, one keystroke in a line draws that line's cells, handle and menu alone; whatever else a
 * row shows (its place, the groups it moves to, the drag over it, the grab, `disabled`, the labels)
 * still reaches it, and its handlers act on the editor's latest state. A host passing a new
 * `renderLine` on each render (the order screens) has every row drawn, as before.
 *
 * The counts: `renderLine` per line key (the cells), and the labels the row composes while it is
 * drawn — `reorder.itemHandle` (the handle) and `moveLine` (the menu) — per line name.
 */

interface Line {
  key: string;
  groupKey: string | null;
  name: string;
  quantity: string;
}

const cellRenders = new Map<string, number>();
const handleRenders = new Map<string, number>();
const menuRenders = new Map<string, number>();
const bump = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? 0) + 1);
};
const clearCounts = (): void => {
  cellRenders.clear();
  handleRenders.clear();
  menuRenders.clear();
};

function reorderLabels(prefix: string): GroupedReorderLabels {
  return {
    itemGrabbed: (c) => `Grabbed ${c.name}`,
    itemMoved: (c) => `${c.name} moved to ${c.section}, ${c.index} of ${c.total}`,
    itemDropped: (c) => `${c.name} dropped`,
    itemCancelled: (c) => `${c.name} back`,
    groupGrabbed: (c) => `Grabbed group ${c.name}`,
    groupMoved: (c) => `Group ${c.name} moved to ${c.index} of ${c.total}`,
    groupDropped: (c) => `Group ${c.name} dropped`,
    groupCancelled: (c) => `Group ${c.name} back`,
    atStart: (c) => `${c.name} is first`,
    atEnd: (c) => `${c.name} is last`,
    itemHandle: (c) => {
      bump(handleRenders, c.name);
      return `${prefix}Drag ${c.name}`;
    },
    groupHandle: (c) => `Drag group ${c.name}`,
  };
}

function labelsIn(prefix: string): LineGroupsEditorLabels {
  return {
    addGroup: 'Add group',
    groupName: 'Group name',
    groupNamePlaceholder: 'e.g. Ground floor',
    nameRequired: 'Enter a group name.',
    deleteGroup: (c) => `Delete group ${c.name}`,
    deletedAnnouncement: (c) => `Group ${c.name} deleted.`,
    ungrouped: 'Ungrouped',
    emptyGroup: 'Drag lines here.',
    moveToGroup: (c) => `Move ${c.name} to group`,
    moveLine: (c) => {
      bump(menuRenders, c.name);
      return `${prefix}Move ${c.name}`;
    },
    moveLineUp: 'Move up',
    moveLineDown: 'Move down',
    dropAtEnd: 'Drop here to put it last',
    moveGroupUp: (c) => `Move group ${c.name} up`,
    moveGroupDown: (c) => `Move group ${c.name} down`,
    limitReached: (c) => `At most ${c.max} groups.`,
    instructions: 'Press Space to lift a line.',
    reorder: reorderLabels(prefix),
  };
}
const ENGLISH = labelsIn('');
const OTHER = labelsIn('Other: ');

const GROUPS: LineGroupsEditorGroup[] = [
  { key: 'g1', name: 'Ground floor' },
  { key: 'g2', name: 'Options' },
];
const LINES: Line[] = [
  { key: 'l1', groupKey: 'g1', name: 'Bolt', quantity: '1' },
  { key: 'l2', groupKey: 'g1', name: 'Nut', quantity: '2' },
  { key: 'l3', groupKey: 'g2', name: 'Washer', quantity: '3' },
  { key: 'l4', groupKey: null, name: 'Screw', quantity: '4' },
];

interface HarnessProps {
  groups?: LineGroupsEditorGroup[];
  /** The order screens' way: a new `renderLine` on every render. */
  inlineRender?: boolean;
  disabled?: boolean;
  labels?: LineGroupsEditorLabels;
}

function Harness(props: HarnessProps): ReactElement {
  const [groups, setGroups] = useState(props.groups ?? GROUPS);
  const [lines, setLines] = useState(LINES);
  const setQuantity = useCallback((key: string, quantity: string): void => {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, quantity } : line)));
  }, []);
  const stable = useCallback(
    (line: Line, slots: LineGroupsEditorLineSlots): ReactElement => {
      bump(cellRenders, line.key);
      return (
        <>
          <td>
            {slots.handle}
            {slots.moveMenu}
            <span>{line.name}</span>
          </td>
          <td>
            <input aria-label={`Quantity ${line.name}`} value={line.quantity} onChange={(event) => setQuantity(line.key, event.target.value)} />
          </td>
        </>
      );
    },
    [setQuantity],
  );
  const detail = useCallback((line: Line): ReactElement => <span data-testid={`detail-${line.key}`}>Details of {line.name}</span>, []);
  const groupsProp = useMemo(() => groups, [groups]);
  return (
    <LineGroupsEditor<Line>
      layout="table"
      columnCount={2}
      labelRows
      stepMoves
      reorderUngrouped
      lineMenuModal={false}
      groups={groupsProp}
      lines={lines}
      disabled={props.disabled ?? false}
      onChange={(next) => {
        setGroups(next.groups);
        setLines(next.lines);
      }}
      getLineLabel={(line) => line.name}
      renderLine={props.inlineRender ? (line, slots) => stable(line, slots) : stable}
      renderLineDetail={detail}
      labels={props.labels ?? ENGLISH}
    />
  );
}

const rowOf = (name: string): HTMLElement => screen.getByRole('row', { name });
const order = (): string[] => [...document.querySelectorAll('tr[aria-label]')].map((row) => row.getAttribute('aria-label')!);

async function openMenu(name: string): Promise<HTMLElement> {
  await userEvent.click(within(rowOf(name)).getByRole('button', { name: `Move ${name}` }));
  return screen.findByRole('menu');
}

beforeEach(clearCounts);

describe('LineGroupsEditor — memoised line rows (issue #3700)', () => {
  it.each([
    ['grouped', GROUPS],
    ['ungrouped', []],
  ])('one keystroke in a line draws that line’s cells, handle and menu alone (%s)', async (_label, groups) => {
    render(<Harness groups={groups} />);
    clearCounts();
    await userEvent.type(screen.getByRole('textbox', { name: 'Quantity Nut' }), '5');
    expect(screen.getByRole('textbox', { name: 'Quantity Nut' })).toHaveValue('25');
    expect([...cellRenders.keys()]).toEqual(['l2']);
    expect([...handleRenders.keys()]).toEqual(['Nut']);
    expect([...menuRenders.keys()]).toEqual(['Nut']);
  });

  it('a host whose renderLine is new on each render has every row drawn, as before', async () => {
    render(<Harness inlineRender />);
    clearCounts();
    await userEvent.type(screen.getByRole('textbox', { name: 'Quantity Nut' }), '5');
    expect([...cellRenders.keys()].sort()).toEqual(['l1', 'l2', 'l3', 'l4']);
  });

  it('a renamed group is named in every other row’s Move to group menu', async () => {
    render(<Harness />);
    const names = screen.getAllByRole('textbox', { name: 'Group name' });
    await userEvent.type(names[1]!, ' and extras');
    // Bolt is in the first group: its row did not change, its menu's targets did.
    const menu = await openMenu('Bolt');
    expect(within(menu).getByRole('menuitem', { name: 'Options and extras' })).toBeInTheDocument();
  });

  it('Move up / Move down are disabled at the ends after any move, and a step acts on the latest order', async () => {
    render(<Harness />);
    expect(order()).toEqual(['Bolt', 'Nut', 'Washer', 'Screw']);
    let menu = await openMenu('Bolt');
    expect(within(menu).getByRole('menuitem', { name: 'Move up' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Move down' }));
    await waitFor(() => expect(order()).toEqual(['Nut', 'Bolt', 'Washer', 'Screw']));
    // Nut is first now, Bolt is not.
    menu = await openMenu('Nut');
    expect(within(menu).getByRole('menuitem', { name: 'Move up' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');
    menu = await openMenu('Bolt');
    expect(within(menu).getByRole('menuitem', { name: 'Move up' })).not.toHaveAttribute('aria-disabled');
    await userEvent.keyboard('{Escape}');
    // Screw is last: Move down disabled.
    menu = await openMenu('Screw');
    expect(within(menu).getByRole('menuitem', { name: 'Move down' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');
    // Nut joins Options, after Washer. Screw's place and ends did not change, so its row was not
    // drawn again: its step must read the sections as they are now (Options: Washer, Nut).
    menu = await openMenu('Nut');
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Options' }));
    await waitFor(() => expect(order()).toEqual(['Bolt', 'Washer', 'Nut', 'Screw']));
    menu = await openMenu('Screw');
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Move up' }));
    await waitFor(() => expect(screen.getByText('Screw moved to Options, 3 of 3')).toBeInTheDocument());
    expect(order()).toEqual(['Bolt', 'Washer', 'Nut', 'Screw']);
    // Bolt is first again (Nut left the first group): its Move up is off once more.
    menu = await openMenu('Bolt');
    expect(within(menu).getByRole('menuitem', { name: 'Move up' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('disabled reaches every row: handles and menus off, rows not draggable', () => {
    const { rerender } = render(<Harness />);
    rerender(<Harness disabled />);
    for (const name of ['Bolt', 'Nut', 'Washer', 'Screw']) {
      expect(within(rowOf(name)).getByRole('button', { name: `Drag ${name}` })).toBeDisabled();
      expect(within(rowOf(name)).getByRole('button', { name: `Move ${name}` })).toBeDisabled();
      expect(rowOf(name)).toHaveAttribute('draggable', 'false');
    }
    rerender(<Harness />);
    expect(within(rowOf('Washer')).getByRole('button', { name: 'Drag Washer' })).toBeEnabled();
    expect(rowOf('Washer')).toHaveAttribute('draggable', 'true');
  });

  it('a change of language renames every row’s handle and menu', () => {
    const { rerender } = render(
      <StrictMode>
        <Harness />
      </StrictMode>,
    );
    rerender(
      <StrictMode>
        <Harness labels={OTHER} />
      </StrictMode>,
    );
    for (const name of ['Bolt', 'Nut', 'Washer', 'Screw']) {
      expect(within(rowOf(name)).getByRole('button', { name: `Other: Drag ${name}` })).toBeInTheDocument();
      expect(within(rowOf(name)).getByRole('button', { name: `Other: Move ${name}` })).toBeInTheDocument();
    }
  });

  it('a keyboard grab presses that row’s handle alone, and its moves use the latest order', async () => {
    render(<Harness />);
    const handle = within(rowOf('Nut')).getByRole('button', { name: 'Drag Nut' });
    handle.focus();
    await userEvent.keyboard(' ');
    expect(handle).toHaveAttribute('aria-pressed', 'true');
    expect(within(rowOf('Bolt')).getByRole('button', { name: 'Drag Bolt' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.keyboard('{ArrowUp}');
    await waitFor(() => expect(order()).toEqual(['Nut', 'Bolt', 'Washer', 'Screw']));
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(order()).toEqual(['Bolt', 'Nut', 'Washer', 'Screw']));
    await userEvent.keyboard(' ');
    expect(within(rowOf('Nut')).getByRole('button', { name: 'Drag Nut' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Nut dropped')).toBeInTheDocument();
  });

  it('the drop mark follows the drag onto the rows it concerns, and the drop uses the latest order', async () => {
    render(<Harness />);
    const dataTransfer = { effectAllowed: '', setData: (): void => undefined };
    fireEvent.dragStart(rowOf('Bolt'), { dataTransfer });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rowOf('Bolt')).toHaveAttribute('data-dragging');
    // Dragged downwards onto Washer: it lands after Washer, marked under Washer's detail row.
    fireEvent.dragOver(rowOf('Washer'), { dataTransfer });
    const washerDetail = screen.getByTestId('detail-l3').closest('tr')!;
    expect(washerDetail.className).toContain('border-b-ring');
    fireEvent.dragOver(rowOf('Nut'), { dataTransfer });
    expect(washerDetail.className).not.toContain('border-b-ring');
    fireEvent.drop(rowOf('Nut'), { dataTransfer });
    await waitFor(() => expect(order()).toEqual(['Nut', 'Bolt', 'Washer', 'Screw']));
    expect(rowOf('Bolt')).not.toHaveAttribute('data-dragging');
  });
});
