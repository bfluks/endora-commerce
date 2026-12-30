import { StrictMode, useState, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  LineGroupsEditor,
  type GroupedReorderLabels,
  type LineGroupsEditorGroup,
  type LineGroupsEditorLabels,
} from '@endora-commerce/admin-kit/components';
import { expectNoAxeViolations } from '../helpers/axe';

/**
 * Feature 159, T019 — the domain-free grouping editor
 * (`specs/159-quote-request-item-groups/contracts/ui.md` §1.2). It knows no
 * quote and no order: lines arrive with a `key` and a `groupKey`, every string
 * is a prop, and each line's cells and each section's summary are the
 * caller's.
 */

interface Line {
  key: string;
  groupKey: string | null;
  name: string;
}

const REORDER: GroupedReorderLabels = {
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
  itemHandle: (c) => `Drag ${c.name}`,
  groupHandle: (c) => `Drag group ${c.name}`,
};

const LABELS: LineGroupsEditorLabels = {
  addGroup: 'Add group',
  groupName: 'Group name',
  groupNamePlaceholder: 'e.g. Ground floor',
  nameRequired: 'Enter a group name.',
  deleteGroup: (c) => `Delete group ${c.name}`,
  deletedAnnouncement: (c) => `Group ${c.name} deleted. Its lines moved to Ungrouped.`,
  ungrouped: 'Ungrouped',
  emptyGroup: 'Drag lines here or use Move to group.',
  moveToGroup: (c) => `Move ${c.name} to group`,
  moveGroupUp: (c) => `Move group ${c.name} up`,
  moveGroupDown: (c) => `Move group ${c.name} down`,
  limitReached: (c) => `A document can have at most ${c.max} groups.`,
  instructions: 'Press Space to lift a line, the arrow keys to move it, Space to drop it.',
  reorder: REORDER,
};

const LINES: Line[] = [
  { key: 'l1', groupKey: 'g1', name: 'Bolt' },
  { key: 'l2', groupKey: 'g1', name: 'Nut' },
  { key: 'l3', groupKey: null, name: 'Washer' },
];
const GROUPS: LineGroupsEditorGroup[] = [
  { key: 'g1', name: 'Ground floor' },
  { key: 'g2', name: 'Options' },
];

interface HarnessProps {
  groups?: LineGroupsEditorGroup[];
  lines?: Line[];
  readOnly?: boolean;
  maxGroups?: number;
  onChange?: (next: { groups: LineGroupsEditorGroup[]; lines: Line[] }) => void;
  renderSummary?: (lines: readonly Line[], section: { kind: 'group' | 'ungrouped'; name: string | null }) => ReactElement;
}

let nextKey = 0;

function Harness(props: HarnessProps): ReactElement {
  const [groups, setGroups] = useState(props.groups ?? GROUPS);
  const [lines, setLines] = useState(props.lines ?? LINES);
  return (
    <div>
      <LineGroupsEditor<Line>
        groups={groups}
        lines={lines}
        onChange={(next) => {
          props.onChange?.(next);
          setGroups(next.groups);
          setLines(next.lines);
        }}
        getLineLabel={(line) => line.name}
        createGroupKey={() => `new-${(nextKey += 1)}`}
        renderLine={(line, slots) => (
          <div data-testid={`line-${line.key}`}>
            {slots.handle}
            <span>{line.name}</span>
            {slots.moveMenu}
          </div>
        )}
        {...(props.renderSummary ? { renderSummary: props.renderSummary } : {})}
        {...(props.readOnly ? { readOnly: true } : {})}
        {...(props.maxGroups !== undefined ? { maxGroups: props.maxGroups } : {})}
        labels={LABELS}
      />
    </div>
  );
}

function renderEditor(props: HarnessProps = {}) {
  return render(
    <StrictMode>
      <Harness {...props} />
    </StrictMode>,
  );
}

const lineOrder = (): string[] =>
  screen.getAllByTestId(/^line-/).map((element) => element.getAttribute('data-testid')!.slice(5));

describe('LineGroupsEditor', () => {
  it('with no group renders the bare line list: no headings, no summaries', () => {
    const summary = vi.fn(() => <p>summary</p>);
    renderEditor({ groups: [], lines: LINES.map((line) => ({ ...line, groupKey: null })), renderSummary: summary });
    expect(screen.queryAllByRole('heading')).toEqual([]);
    expect(lineOrder()).toEqual(['l1', 'l2', 'l3']);
    expect(summary).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add group' })).toBeEnabled();
  });

  it('renders groups in order, then Ungrouped last with no controls', () => {
    renderEditor();
    const sections = screen.getAllByRole('region');
    expect(sections.map((section) => section.getAttribute('aria-label'))).toEqual(['Ground floor', 'Options', 'Ungrouped']);
    const ungrouped = sections[2]!;
    expect(within(ungrouped).getByRole('heading', { name: 'Ungrouped' })).toBeInTheDocument();
    expect(within(ungrouped).queryByRole('textbox')).toBeNull();
    expect(within(ungrouped).queryByRole('button', { name: /^(Delete group|Move group|Drag group)/ })).toBeNull();
    expect(lineOrder()).toEqual(['l1', 'l2', 'l3']);
  });

  it('Add group appends a group and focuses its name field', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderEditor({ onChange });
    await user.click(screen.getByRole('button', { name: 'Add group' }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ groups: [...GROUPS, { key: expect.stringMatching(/^new-/), name: '' }] }),
    );
    const fields = screen.getAllByRole('textbox', { name: 'Group name' });
    expect(fields).toHaveLength(3);
    expect(document.activeElement).toBe(fields[2]);
  });

  it('renames a group and shows the error for an empty name once the field is left', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderEditor({ onChange });
    const field = screen.getAllByRole('textbox', { name: 'Group name' })[1]!;
    await user.clear(field);
    await user.tab();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a group name.')).toBeInTheDocument();
    await user.type(field, 'Extras');
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ groups: [GROUPS[0], { key: 'g2', name: 'Extras' }] }),
    );
    expect(field).not.toHaveAttribute('aria-invalid');
  });

  it('deleting a group moves its lines to Ungrouped, in order, and says so', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderEditor({ onChange });
    await user.click(screen.getByRole('button', { name: 'Delete group Ground floor' }));
    const last = onChange.mock.lastCall![0] as { groups: LineGroupsEditorGroup[]; lines: Line[] };
    expect(last.groups).toEqual([GROUPS[1]]);
    expect(last.lines.map((line) => [line.key, line.groupKey])).toEqual([
      ['l3', null],
      ['l1', null],
      ['l2', null],
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('Group Ground floor deleted. Its lines moved to Ungrouped.');
  });

  // Defect (third review round): deleting a group left focus on `body`.
  it('deleting a group focuses the next group’s name, else the previous one, else Add group', async () => {
    const user = userEvent.setup();
    renderEditor({
      groups: [...GROUPS, { key: 'g3', name: 'Attic' }],
    });
    await user.click(screen.getByRole('button', { name: 'Delete group Options' }));
    expect(document.activeElement).toBe(screen.getAllByRole('textbox', { name: 'Group name' })[1]);
    expect(document.activeElement).toHaveValue('Attic');
    await user.click(screen.getByRole('button', { name: 'Delete group Attic' }));
    expect(document.activeElement).toHaveValue('Ground floor');
    await user.click(screen.getByRole('button', { name: 'Delete group Ground floor' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add group' }));
  });

  it('an empty group shows the drop hint', () => {
    renderEditor();
    const options = screen.getByRole('region', { name: 'Options' });
    expect(within(options).getByText('Drag lines here or use Move to group.')).toBeInTheDocument();
  });

  it('Move to group lists every other section and moves the line to the end of the one chosen', async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByRole('button', { name: 'Move Washer to group' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Ground floor', 'Options']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Ground floor' }));
    expect(lineOrder()).toEqual(['l1', 'l2', 'l3']);
    const ground = screen.getByRole('region', { name: 'Ground floor' });
    expect(within(ground).getByTestId('line-l3')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Washer moved to Ground floor, 3 of 3');
  });

  it('moves groups with Move up / Move down; the first cannot go up, the last cannot go down', async () => {
    const user = userEvent.setup();
    renderEditor();
    expect(screen.getByRole('button', { name: 'Move group Ground floor up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move group Options down' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Move group Options up' }));
    expect(screen.getAllByRole('region').map((section) => section.getAttribute('aria-label'))).toEqual([
      'Options',
      'Ground floor',
      'Ungrouped',
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('Group Options moved to 1 of 2');
  });

  it('grows every 32 px icon control of a group heading to a 44 × 44 hit area on a coarse pointer (#1567)', () => {
    // jsdom lays nothing out: the rule is pinned by its classes (ux-laws §Fitts).
    renderEditor();
    for (const name of [
      'Move group Options up',
      'Move group Options down',
      'Delete group Options',
      'Move Washer to group',
    ]) {
      const cls = screen.getAllByRole('button', { name })[0]!.className;
      expect(cls, name).toContain('h-8');
      expect(cls, name).toContain('relative');
      expect(cls, name).toContain("pointer-coarse:before:content-['']");
      expect(cls, name).toContain('pointer-coarse:before:-inset-1.5');
    }
  });

  it('disables Add group at the limit and says why', () => {
    renderEditor({ maxGroups: 2 });
    const add = screen.getByRole('button', { name: 'Add group' });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription('A document can have at most 2 groups.');
  });

  it('read-only renders headings and summaries and no control at all', () => {
    renderEditor({ readOnly: true, renderSummary: (lines) => <p>{`${lines.length} items`}</p> });
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Ground floor', 'Ungrouped']);
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryAllByRole('textbox')).toEqual([]);
    expect(screen.getByText('2 items')).toBeInTheDocument();
    expect(screen.getByText('1 items')).toBeInTheDocument();
  });

  it('hands renderSummary each section’s lines, empty groups included while editing', () => {
    const summary = vi.fn((_lines: readonly Line[], _section: { kind: 'group' | 'ungrouped'; name: string | null }) => <p>s</p>);
    renderEditor({ renderSummary: summary });
    const calls = summary.mock.calls.slice(-3);
    expect(calls.map(([lines, section]) => [section.name, lines.map((line) => line.key)])).toEqual([
      ['Ground floor', ['l1', 'l2']],
      ['Options', []],
      [null, ['l3']],
    ]);
  });

  it('has no automated accessibility violation', async () => {
    const { container } = renderEditor({});
    await expectNoAxeViolations(container);
  });

  it('has no automated accessibility violation read-only', async () => {
    const { container } = renderEditor({ readOnly: true });
    await expectNoAxeViolations(container);
  });

  describe('table layout (a screen whose lines are table rows)', () => {
    function TableHarness(props: { groups?: LineGroupsEditorGroup[]; lines?: Line[]; readOnly?: boolean }): ReactElement {
      const [groups, setGroups] = useState(props.groups ?? GROUPS);
      const [lines, setLines] = useState(props.lines ?? LINES);
      return (
        <LineGroupsEditor<Line>
          layout="table"
          columnCount={2}
          tableHeader={
            <tr>
              <th>Product</th>
              <th>Actions</th>
            </tr>
          }
          groups={groups}
          lines={lines}
          onChange={(next) => {
            setGroups(next.groups);
            setLines(next.lines);
          }}
          getLineLabel={(line) => line.name}
          renderLine={(line, slots) => (
            <>
              <td data-line-name>{line.name}</td>
              <td>
                {slots.handle}
                {slots.moveMenu}
              </td>
            </>
          )}
          renderSummary={(sectionLines) => <span>{`${sectionLines.length} lines`}</span>}
          {...(props.readOnly ? { readOnly: true } : {})}
          labels={LABELS}
        />
      );
    }

    it('renders one table: the caller’s header, a row group per section headed by its controls, lines as rows', async () => {
      const user = userEvent.setup();
      render(
        <StrictMode>
          <TableHarness />
        </StrictMode>,
      );
      const table = screen.getByRole('table');
      expect(within(table).getAllByRole('rowgroup').map((group) => group.getAttribute('aria-label'))).toEqual([
        null,
        'Ground floor',
        'Options',
        'Ungrouped',
      ]);
      expect(screen.getByText('Bolt', { selector: '[data-line-name]' }).closest('tr')).not.toBeNull();
      const ground = within(table).getByRole('rowgroup', { name: 'Ground floor' });
      expect(within(ground).getByRole('textbox', { name: 'Group name' })).toHaveValue('Ground floor');
      expect(within(ground).getByText('2 lines')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Move Washer to group' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Options' }));
      expect(within(within(table).getByRole('rowgroup', { name: 'Options' })).getByText('Washer')).toBeInTheDocument();
      await expectNoAxeViolations(document.body);
    });

    it('with no group it is the plain table: no section rows, no summary', () => {
      render(<TableHarness groups={[]} lines={LINES.map((line) => ({ ...line, groupKey: null }))} />);
      const table = screen.getByRole('table');
      expect(within(table).getAllByRole('row')).toHaveLength(4);
      expect(within(table).queryByText(/lines$/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Add group' })).toBeInTheDocument();
    });

    // `specs/208-quote-line-editing/` (contracts/admin-ui.md §2a) — a caller whose table scrolls inside
    // its own measured container (sticky columns, edge shadows) and names its lines' rows.
    function OwnTableHarness(props: { groups?: LineGroupsEditorGroup[]; lines?: Line[] }): ReactElement {
      const [groups, setGroups] = useState(props.groups ?? GROUPS);
      const [lines, setLines] = useState(props.lines ?? LINES);
      return (
        <LineGroupsEditor<Line>
          layout="table"
          columnCount={2}
          tableHeader={
            <tr>
              <th>Product</th>
              <th>Actions</th>
            </tr>
          }
          renderTable={({ header, body }) => (
            <div data-testid="own-scroll">
              <table>
                <caption>Lines</caption>
                {header}
                {body}
              </table>
            </div>
          )}
          labelRows
          spanContentClassName="keep-in-view"
          groups={groups}
          lines={lines}
          onChange={(next) => {
            setGroups(next.groups);
            setLines(next.lines);
          }}
          getLineLabel={(line) => line.name}
          renderLine={(line, slots) => (
            <>
              {/* Not the label: a row named from its content would read "Bolt · l1". */}
              <td>{`${line.name} · ${line.key}`}</td>
              <td>
                {slots.handle}
                {slots.moveMenu}
              </td>
            </>
          )}
          renderSummary={(sectionLines) => <span>{`${sectionLines.length} lines`}</span>}
          renderSectionFooter={(section) => <span>{`Add to ${section.name ?? 'Ungrouped'}`}</span>}
          labels={LABELS}
        />
      );
    }

    it('renders the table in the caller’s container, with no scroll container of its own (renderTable)', () => {
      render(<OwnTableHarness />);
      const table = screen.getByRole('table', { name: 'Lines' });
      // The caller's container is the table's only wrapper: a kit wrapper in between would be a
      // second scroll container, and sticky cells would stick to it instead of the caller's.
      expect(table.parentElement).toBe(screen.getByTestId('own-scroll'));
      expect(within(table).getByRole('rowgroup', { name: 'Ground floor' })).toBeInTheDocument();
    });

    it('uses the caller’s container with no group too', () => {
      render(<OwnTableHarness groups={[]} lines={LINES.map((line) => ({ ...line, groupKey: null }))} />);
      expect(screen.getByRole('table', { name: 'Lines' }).parentElement).toBe(screen.getByTestId('own-scroll'));
    });

    it('names each line’s row by its label (labelRows), grouped or not, and moves keep the name', async () => {
      const user = userEvent.setup();
      const { unmount } = render(<OwnTableHarness />);
      expect(screen.getByRole('row', { name: 'Bolt' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Move Washer to group' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Options' }));
      expect(within(screen.getByRole('rowgroup', { name: 'Options' })).getByRole('row', { name: 'Washer' })).toBeInTheDocument();
      unmount();
      render(<OwnTableHarness groups={[]} lines={LINES.map((line) => ({ ...line, groupKey: null }))} />);
      expect(screen.getAllByRole('row', { name: /^(Bolt|Nut|Washer)$/ })).toHaveLength(3);
    });

    it('wraps the content of every spanning row it renders in spanContentClassName', () => {
      render(<OwnTableHarness />);
      const kept = (text: string): Element | null => screen.getByText(text).closest('.keep-in-view');
      expect(kept('2 lines')).not.toBeNull();
      expect(kept('Add to Ground floor')).not.toBeNull();
      expect(kept(LABELS.emptyGroup)).not.toBeNull();
      expect(screen.getAllByRole('textbox', { name: 'Group name' })[0]!.closest('.keep-in-view')).not.toBeNull();
      expect(kept('Ungrouped')).not.toBeNull();
    });

    it('without the options it renders as before: kit wrapper, unnamed rows', () => {
      render(<TableHarness />);
      const table = screen.getByRole('table');
      expect(table.parentElement?.tagName).toBe('DIV');
      expect(table.querySelector('tr[aria-label]')).toBeNull();
      expect(document.querySelector('.keep-in-view')).toBeNull();
    });

    it('read-only: group names as headers, no control', () => {
      render(<TableHarness readOnly />);
      expect(screen.queryAllByRole('button')).toEqual([]);
      expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
        'Product',
        'Actions',
        'Ground floor',
        'Ungrouped',
      ]);
    });
  });

  describe('spec 208 opt-ins: reorderUngrouped, renderLineDetail, stepMoves', () => {
    const STEP_LABELS: Partial<LineGroupsEditorLabels> = {
      moveLine: (c) => `Move ${c.name}`,
      moveLineUp: 'Move up',
      moveLineDown: 'Move down',
      dropAtEnd: 'Drop here to place it last',
    };
    function OptInHarness(props: {
      reorderUngrouped?: boolean;
      detail?: boolean;
      stepMoves?: boolean;
      grouped?: boolean;
      nonModalMenu?: boolean;
      moveLabels?: (line: Line) => { handle: string; menu: string } | null;
      onChange?: (next: { groups: LineGroupsEditorGroup[]; lines: Line[] }) => void;
    }): ReactElement {
      const [groups, setGroups] = useState<LineGroupsEditorGroup[]>(props.grouped ? GROUPS : []);
      const [lines, setLines] = useState<Line[]>(props.grouped ? LINES : LINES.map((line) => ({ ...line, groupKey: null })));
      return (
        <LineGroupsEditor<Line>
          layout="table"
          columnCount={2}
          labelRows
          groups={groups}
          lines={lines}
          onChange={(next) => {
            props.onChange?.(next);
            setGroups(next.groups);
            setLines(next.lines);
          }}
          getLineLabel={(line) => line.name}
          renderLine={(line, slots) => (
            <>
              <td data-line-name>{line.name}</td>
              <td>
                {slots.handle}
                {slots.moveMenu}
              </td>
            </>
          )}
          {...(props.reorderUngrouped ? { reorderUngrouped: true } : {})}
          {...(props.detail ? { renderLineDetail: (line: Line) => <p>{`About ${line.name}`}</p> } : {})}
          {...(props.stepMoves ? { stepMoves: true } : {})}
          {...(props.nonModalMenu ? { lineMenuModal: false } : {})}
          {...(props.moveLabels ? { getLineMoveLabels: props.moveLabels } : {})}
          labels={{ ...LABELS, ...STEP_LABELS }}
        />
      );
    }
    const names = (): string[] =>
      screen.getAllByText(/^(Bolt|Nut|Washer)$/, { selector: '[data-line-name]' }).map((cell) => cell.textContent!);

    it('without reorderUngrouped a list with no group has no handle and no menu, as before', () => {
      render(<OptInHarness />);
      expect(screen.queryByRole('button', { name: /^Drag / })).toBeNull();
      expect(screen.queryByRole('button', { name: /to group$/ })).toBeNull();
    });

    it('with reorderUngrouped the ungrouped lines move by keyboard, announced, with no Move to group menu', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <StrictMode>
          <OptInHarness reorderUngrouped onChange={onChange} />
        </StrictMode>,
      );
      expect(screen.queryByRole('button', { name: /to group$/ })).toBeNull();
      const handle = screen.getByRole('button', { name: 'Drag Washer' });
      expect(handle).toHaveAccessibleDescription(LABELS.instructions!);
      handle.focus();
      await user.keyboard(' ');
      await user.keyboard('{ArrowUp}');
      await user.keyboard('{ArrowUp}');
      await user.keyboard(' ');
      expect(names()).toEqual(['Washer', 'Bolt', 'Nut']);
      expect(onChange).toHaveBeenLastCalledWith({
        groups: [],
        lines: [
          { key: 'l3', groupKey: null, name: 'Washer' },
          { key: 'l1', groupKey: null, name: 'Bolt' },
          { key: 'l2', groupKey: null, name: 'Nut' },
        ],
      });
      expect(screen.getByRole('status')).toHaveTextContent('Washer dropped');
    });

    it('renderLineDetail puts a second row under its line, unnamed, that moves with it', async () => {
      const user = userEvent.setup();
      render(<OptInHarness reorderUngrouped detail />);
      const rows = screen.getAllByRole('row');
      expect(rows.map((row) => [row.getAttribute('aria-label'), row.textContent])).toEqual([
        ['Bolt', 'Bolt'],
        [null, 'About Bolt'],
        ['Nut', 'Nut'],
        [null, 'About Nut'],
        ['Washer', 'Washer'],
        [null, 'About Washer'],
      ]);
      const detailCell = within(rows[1]!).getByRole('cell');
      expect(detailCell).toHaveAttribute('colspan', '2');
      screen.getByRole('button', { name: 'Drag Bolt' }).focus();
      await user.keyboard(' {ArrowDown} ');
      expect(screen.getAllByRole('row').map((row) => row.textContent)).toEqual([
        'Nut',
        'About Nut',
        'Bolt',
        'About Bolt',
        'Washer',
        'About Washer',
      ]);
    });

    const lineRow = (name: string): HTMLElement => screen.getByRole('row', { name });
    /** Starts a pointer drag on a line's row; the editor marks it a tick later, after the drag image. */
    async function startDrag(name: string): Promise<void> {
      fireEvent.dragStart(lineRow(name));
      await act(async () => {
        await new Promise((done) => setTimeout(done, 0));
      });
    }

    // Defect (second review round): without groups a drop always landed *before* the line dropped
    // on, so no pointer drag could put a line last.
    it('offers a drop zone after the last line while a line is dragged, and a drop there puts it last', async () => {
      render(<OptInHarness reorderUngrouped detail />);
      expect(screen.queryByText('Drop here to place it last')).toBeNull();
      await startDrag('Bolt');
      const zone = screen.getByText('Drop here to place it last');
      fireEvent.dragOver(zone);
      fireEvent.drop(zone);
      expect(names()).toEqual(['Nut', 'Washer', 'Bolt']);
      expect(screen.getByRole('status')).toHaveTextContent('Bolt moved to Ungrouped, 3 of 3');
      expect(screen.queryByText('Drop here to place it last')).toBeNull();
    });

    // Defect (second review round): while a line was dragged only its upper row looked dragged.
    it('shades both rows of the dragged line until the drag ends', async () => {
      render(<OptInHarness reorderUngrouped detail />);
      await startDrag('Nut');
      const main = lineRow('Nut');
      const detail = main.nextElementSibling as HTMLElement;
      expect(detail).toHaveTextContent('About Nut');
      expect(main).toHaveAttribute('data-dragging');
      expect(detail).toHaveAttribute('data-dragging');
      expect(lineRow('Bolt')).not.toHaveAttribute('data-dragging');
      fireEvent.dragEnd(main);
      expect(lineRow('Nut')).not.toHaveAttribute('data-dragging');
    });

    // Defect (second review round): dragging was the only pointer way to move a line within its
    // section (WCAG 2.5.7), on touch too.
    // Sixth review round: a caller names a line's handle and menu trigger itself when the generic
    // labels around `getLineLabel` would not read naturally (a quote's separator).
    it('getLineMoveLabels names a line’s handle and menu trigger; null keeps the labels; announcements keep getLineLabel', async () => {
      const user = userEvent.setup();
      render(
        <OptInHarness
          reorderUngrouped
          stepMoves
          moveLabels={(line) => (line.name === 'Nut' ? { handle: 'Reorder the nut', menu: 'Move the nut' } : null)}
        />,
      );
      expect(screen.getByRole('button', { name: 'Reorder the nut' })).toHaveAccessibleDescription(LABELS.instructions!);
      expect(screen.getByRole('button', { name: 'Move the nut' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Drag Bolt' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Move Bolt' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Move the nut' }));
      await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Move down' }));
      expect(screen.getByRole('status')).toHaveTextContent('Nut moved to Ungrouped, 3 of 3');
    });

    it('stepMoves: Move up / Move down in the line’s menu without groups, announced, disabled at the ends, focus on the menu', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<OptInHarness reorderUngrouped stepMoves onChange={onChange} />);
      await user.click(screen.getByRole('button', { name: 'Move Bolt' }));
      let menu = await screen.findByRole('menu');
      expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Move up', 'Move down']);
      expect(within(menu).getByRole('menuitem', { name: 'Move up' })).toHaveAttribute('aria-disabled', 'true');
      await user.click(within(menu).getByRole('menuitem', { name: 'Move down' }));
      expect(names()).toEqual(['Nut', 'Bolt', 'Washer']);
      expect(screen.getByRole('status')).toHaveTextContent('Bolt moved to Ungrouped, 2 of 3');
      expect(onChange).toHaveBeenLastCalledWith({
        groups: [],
        lines: [
          { key: 'l2', groupKey: null, name: 'Nut' },
          { key: 'l1', groupKey: null, name: 'Bolt' },
          { key: 'l3', groupKey: null, name: 'Washer' },
        ],
      });
      await act(async () => {
        await new Promise((done) => setTimeout(done, 0));
      });
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Bolt' }));
      await user.click(screen.getByRole('button', { name: 'Move Washer' }));
      menu = await screen.findByRole('menu');
      expect(within(menu).getByRole('menuitem', { name: 'Move down' })).toHaveAttribute('aria-disabled', 'true');
    });

    it('stepMoves with groups: the steps cross into the next section, the groups follow in the same menu', async () => {
      const user = userEvent.setup();
      render(<OptInHarness stepMoves grouped />);
      await user.click(screen.getByRole('button', { name: 'Move Nut' }));
      const menu = await screen.findByRole('menu');
      expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Move up',
        'Move down',
        'Options',
        'Ungrouped',
      ]);
      await user.click(within(menu).getByRole('menuitem', { name: 'Move down' }));
      expect(within(screen.getByRole('rowgroup', { name: 'Options' })).getByText('Nut')).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Nut moved to Options, 1 of 1');
    });

    // Defect (third review round): the modal line menu locked the page's scroll, and with the
    // theme's `overflow-x: clip` the page jumped to the top when the menu opened after a scroll.
    it('lineMenuModal={false}: the line menu locks neither scroll nor pointer, and keeps Escape, outside click and focus return', async () => {
      const user = userEvent.setup();
      render(<OptInHarness reorderUngrouped stepMoves nonModalMenu />);
      const trigger = screen.getByRole('button', { name: 'Move Bolt' });
      await user.click(trigger);
      await screen.findByRole('menu');
      expect(document.body).not.toHaveAttribute('data-scroll-locked');
      expect(document.body.style.pointerEvents).not.toBe('none');
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      await user.click(trigger);
      await screen.findByRole('menu');
      await user.click(screen.getByText('Washer'));
      expect(screen.queryByRole('menu')).toBeNull();
    });

    // Defect (fourth review round): a press outside the open non-modal menu also pressed what was
    // under it — it removed a line, and pressed Save — and left the focus there. Fifth review round:
    // without the transparent layer that first fixed it, which covered the page's inner scroller.
    it('lineMenuModal={false}: the first press outside only closes the menu and returns focus, with nothing covering the page', async () => {
      const user = userEvent.setup();
      render(<OptInHarness reorderUngrouped stepMoves nonModalMenu />);
      const covering = (): Element[] => Array.from(document.querySelectorAll('.fixed.inset-0, [data-row-action-menu-shield]'));
      const trigger = screen.getByRole('button', { name: 'Move Bolt' });
      const handle = screen.getByRole('button', { name: 'Drag Washer' });
      await user.click(trigger);
      await screen.findByRole('menu');
      expect(covering()).toEqual([]);
      // A press on another line's drag handle: taken before the page sees it, so no drag starts.
      const down = fireEvent.pointerDown(handle, { pointerId: 1, button: 0, pointerType: 'mouse' });
      expect(down).toBe(false);
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(fireEvent.mouseDown(handle)).toBe(false);
      expect(fireEvent.dragStart(handle)).toBe(false);
      expect(fireEvent.pointerUp(handle, { pointerId: 1, button: 0, pointerType: 'mouse' })).toBe(false);
      expect(fireEvent.click(handle)).toBe(false);
      expect(names()).toEqual(['Bolt', 'Nut', 'Washer']);
      expect(document.activeElement).toBe(trigger);
      // The press has ended: the next one is the page's own.
      expect(fireEvent.click(handle)).toBe(true);
      // A touch scroll that starts outside: closed at the press, ended by its cancel.
      await user.click(trigger);
      await screen.findByRole('menu');
      fireEvent.pointerDown(handle, { pointerId: 2, pointerType: 'touch' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      fireEvent.pointerCancel(handle, { pointerId: 2, pointerType: 'touch' });
      expect(fireEvent.click(handle)).toBe(true);
      // The deferred item action still works, with focus on the trigger.
      await user.click(trigger);
      await screen.findByRole('menu');
      await user.click(screen.getByRole('menuitem', { name: 'Move down' }));
      await waitFor(() => expect(names()).toEqual(['Nut', 'Bolt', 'Washer']));
      expect(covering()).toEqual([]);
    });

    // Fifth review round: *Move to group* rebuilt the moved line's row in its new section and left
    // the focus on the page body; with `stepMoves` it returns to that line's menu trigger.
    it('stepMoves: Move to group returns the focus to the moved line\'s menu trigger', async () => {
      const user = userEvent.setup();
      render(<OptInHarness stepMoves grouped nonModalMenu />);
      await user.click(screen.getByRole('button', { name: 'Move Nut' }));
      const menu = await screen.findByRole('menu');
      await user.click(within(menu).getByRole('menuitem', { name: 'Options' }));
      expect(within(screen.getByRole('rowgroup', { name: 'Options' })).getByText('Nut')).toBeInTheDocument();
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Nut' })));
    });

    it('without lineMenuModal the line menu stays modal, as on the order screens', async () => {
      const user = userEvent.setup();
      render(<OptInHarness reorderUngrouped stepMoves />);
      await user.click(screen.getByRole('button', { name: 'Move Bolt' }));
      await screen.findByRole('menu');
      expect(document.body.style.pointerEvents).toBe('none');
      expect(document.querySelectorAll('.fixed.inset-0, [data-row-action-menu-shield]')).toHaveLength(0);
      await user.keyboard('{Escape}');
    });

    /** A pointer drag of one line's row onto another's. */
    async function dragOnto(from: string, to: string): Promise<void> {
      await startDrag(from);
      fireEvent.dragOver(lineRow(to));
      fireEvent.drop(lineRow(to));
    }

    // Defect (third review round): a drop landed before its target, so dropping a line on the row
    // directly below it put it back where it was.
    it('stepMoves: a line dropped downwards lands after its target, upwards before it, without groups', async () => {
      render(<OptInHarness reorderUngrouped stepMoves />);
      await dragOnto('Bolt', 'Nut');
      expect(names()).toEqual(['Nut', 'Bolt', 'Washer']);
      await dragOnto('Washer', 'Bolt');
      expect(names()).toEqual(['Nut', 'Washer', 'Bolt']);
    });

    it('stepMoves with groups: downwards after the target, also into the next section; upwards before it', async () => {
      render(<OptInHarness stepMoves grouped />);
      await dragOnto('Bolt', 'Nut');
      expect(within(screen.getByRole('rowgroup', { name: 'Ground floor' })).getAllByText(/^(Bolt|Nut)$/).map((c) => c.textContent)).toEqual([
        'Nut',
        'Bolt',
      ]);
      await dragOnto('Nut', 'Washer');
      expect(within(screen.getByRole('rowgroup', { name: 'Ungrouped' })).getAllByText(/^(Nut|Washer)$/).map((c) => c.textContent)).toEqual([
        'Washer',
        'Nut',
      ]);
      await dragOnto('Washer', 'Bolt');
      expect(within(screen.getByRole('rowgroup', { name: 'Ground floor' })).getAllByText(/^(Bolt|Washer)$/).map((c) => c.textContent)).toEqual([
        'Washer',
        'Bolt',
      ]);
    });

    const sectionNames = (section: string): string[] =>
      within(screen.getByRole('rowgroup', { name: section }))
        .queryAllByText(/^(Bolt|Nut|Washer)$/, { selector: '[data-line-name]' })
        .map((cell) => cell.textContent!);
    /** A section's heading row: the first row of its row group. */
    const headingRow = (section: string): HTMLElement =>
      within(screen.getByRole('rowgroup', { name: section })).getAllByRole('row')[0]!;
    async function dropOn(from: string, target: HTMLElement): Promise<void> {
      await startDrag(from);
      fireEvent.dragOver(target);
      fireEvent.drop(target);
    }

    // Defect (fourth review round): a line dragged down onto a lower group's heading was appended at
    // the group's end, so no single drop could make it the group's first line.
    it('stepMoves: a line dropped on a lower group’s heading lands first; from below, and on the rest of the section, at the end', async () => {
      render(<OptInHarness stepMoves grouped />);
      await dropOn('Bolt', headingRow('Ungrouped'));
      expect(sectionNames('Ungrouped')).toEqual(['Bolt', 'Washer']);
      expect(screen.getByRole('status')).toHaveTextContent('Bolt moved to Ungrouped, 1 of 2');
      // From below, onto a heading: still the end.
      await dropOn('Washer', headingRow('Ground floor'));
      expect(sectionNames('Ground floor')).toEqual(['Nut', 'Washer']);
      // From above, onto the section body rather than its heading: still the end.
      await dropOn('Nut', screen.getByRole('rowgroup', { name: 'Ungrouped' }));
      expect(sectionNames('Ungrouped')).toEqual(['Bolt', 'Nut']);
    });

    it('without stepMoves a drop on a lower group’s heading still lands at its end, as on the order screens', async () => {
      render(<OptInHarness grouped />);
      await dropOn('Bolt', headingRow('Ungrouped'));
      expect(sectionNames('Ungrouped')).toEqual(['Washer', 'Bolt']);
    });

    it('without stepMoves a drop still lands before its target, as on the order screens', async () => {
      render(<OptInHarness reorderUngrouped />);
      await dragOnto('Bolt', 'Nut');
      expect(names()).toEqual(['Bolt', 'Nut', 'Washer']);
    });

    it('without stepMoves the grouped menu is Move to group alone, as before', async () => {
      const user = userEvent.setup();
      render(<OptInHarness grouped />);
      await user.click(screen.getByRole('button', { name: 'Move Nut to group' }));
      const menu = await screen.findByRole('menu');
      expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Options', 'Ungrouped']);
    });
  });
});
