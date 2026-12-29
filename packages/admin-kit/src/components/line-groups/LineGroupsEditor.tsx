import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronDown, ChevronUp, GripVertical, Trash2 } from 'lucide-react';
import { LINE_GROUP_LIMITS } from '@endora-commerce/contracts';
import { Button } from '../../ui/button.js';
import { Input } from '../../ui/input.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table.js';
import { cn } from '../../lib/utils.js';
import { COARSE_POINTER_ICON_HIT_AREA, RowActionMenu, RowActionMenuItem, RowActionMenuSeparator } from '../RowActionMenu.js';
import { ReorderAnnouncer } from '../reorder/ReorderAnnouncer.js';
import { useGroupedReorder, type GroupedReorderLabels } from '../reorder/useGroupedReorder.js';

/** One element for every drag handle: an unchanged icon is not drawn again on each render of a long list. */
const GRIP_ICON = <GripVertical size={16} aria-hidden="true" />;

/**
 * Named, ordered groups of a document's lines — the editor (feature 159,
 * research R-21, `specs/159-quote-request-item-groups/contracts/ui.md` §1.2).
 *
 * Domain-free: it knows no quote and no order. Lines arrive in display order
 * with a `key` and a `groupKey` (`null` = ungrouped); every visible string and
 * every announcement is a prop; each line's cells (`renderLine`) and each
 * section's summary (`renderSummary`) are the caller's, so every surface keeps
 * its own totals rule (research R-15).
 *
 * With no group the editor renders the bare line list — the screen looks as it
 * did before the feature (D1, FR-033). Lines move by pointer drag, by keyboard
 * on their handle, and through a *Move to group* menu (the WCAG 2.5.7
 * single-pointer alternative); groups move by their handle and by *Move up /
 * Move down*. Deleting a group asks nothing: no line is lost — they move to
 * *Ungrouped* — and the live region says so (forgiveness over confirmation).
 */

export interface LineGroupsEditorGroup {
  /** Stable for the editing session; the caller maps it to a stored id. */
  key: string;
  name: string;
}

export interface LineGroupsEditorLine {
  key: string;
  /** `null` = ungrouped. A key naming no group reads as ungrouped. */
  groupKey: string | null;
}

export interface LineGroupsEditorSection {
  kind: 'group' | 'ungrouped';
  /** The group's key; `null` for the ungrouped section. */
  key: string | null;
  /** The group's name; `null` for the ungrouped section. */
  name: string | null;
}

export interface LineGroupsEditorLabels {
  addGroup: string;
  groupName: string;
  groupNamePlaceholder: string;
  nameRequired: string;
  deleteGroup: (context: { name: string }) => string;
  deletedAnnouncement: (context: { name: string }) => string;
  ungrouped: string;
  emptyGroup: string;
  /** The *Move to group* menu trigger's accessible name for one line. */
  moveToGroup: (context: { name: string }) => string;
  moveGroupUp: (context: { name: string }) => string;
  moveGroupDown: (context: { name: string }) => string;
  limitReached: (context: { max: number }) => string;
  /** Keyboard instructions every handle points at. */
  instructions?: string;
  /**
   * `specs/208-quote-line-editing/` — with `stepMoves`: the line menu trigger's accessible name for
   * one line (it then holds more than *Move to group*), and its two step entries.
   */
  moveLine?: (context: { name: string }) => string;
  moveLineUp?: string;
  moveLineDown?: string;
  /**
   * `specs/208-quote-line-editing/` — with `reorderUngrouped` and no group: the text of the drop zone
   * shown after the last line while a line is dragged.
   */
  dropAtEnd?: string;
  reorder: GroupedReorderLabels;
}

export interface LineGroupsEditorLineSlots {
  /**
   * The line's drag handle; `null` when the line cannot move (read-only, or no group without
   * `reorderUngrouped`).
   */
  handle: ReactNode;
  /**
   * The line's *Move to group* menu (with `stepMoves`, also *Move up* / *Move down*); `null` when
   * there is nowhere to move it.
   */
  moveMenu: ReactNode;
}

export interface LineGroupsEditorProps<TLine extends LineGroupsEditorLine> {
  /** In display order; the ungrouped section is implicit and always last. */
  groups: readonly LineGroupsEditorGroup[];
  /** In display order. */
  lines: readonly TLine[];
  /** The whole next state; `lines` in the new display order. */
  onChange: (next: { groups: LineGroupsEditorGroup[]; lines: TLine[] }) => void;
  getLineLabel: (line: TLine) => string;
  /**
   * `specs/208-quote-line-editing/` (sixth review round) — the names of a line's handle and of its
   * menu trigger, when the labels composed around {@link getLineLabel} (`labels.reorder.itemHandle`,
   * `labels.moveLine` / `labels.moveToGroup`) would not read naturally for it, e.g. a spanning row of
   * another kind. `null`, or the prop absent, keeps those labels. Announcements keep `getLineLabel`.
   */
  getLineMoveLabels?: (line: TLine) => { readonly handle: string; readonly menu: string } | null;
  renderLine: (line: TLine, slots: LineGroupsEditorLineSlots) => ReactNode;
  /** A section's summary, from its own lines. Not called for the bare list. */
  renderSummary?: (lines: readonly TLine[], section: LineGroupsEditorSection) => ReactNode;
  /** Below a section's lines while editing — e.g. a per-group *Add product*. */
  renderSectionFooter?: (section: LineGroupsEditorSection) => ReactNode;
  /** Headings and summaries only: no handle, menu, input or button; empty groups hidden. */
  readOnly?: boolean;
  /** Every control off, e.g. while saving. */
  disabled?: boolean;
  maxGroups?: number;
  /**
   * `list` (default): each section a region of line blocks. `table`: one table
   * — the caller's header, a row group per section headed by its controls, and
   * `renderLine` returns the line's **cells**, wrapped here in a row.
   */
  layout?: 'list' | 'table';
  /** Table layout: the header row (`<tr>` with its `<th>`s). */
  tableHeader?: ReactNode;
  /** Table layout: the number of cells `renderLine` returns, for the spanning rows. */
  columnCount?: number;
  /**
   * `specs/208-quote-line-editing/` (FR-022) — a line that is one full-width row, such as a
   * separator, rather than a set of cells. In table layout the editor renders it as **one cell
   * spanning `columnCount`, unpadded**, and `renderLine` returns that cell's **content** (not a
   * `<td>`). It drags, keyboard-moves and *Move to group*s like any line and is announced with
   * `getLineLabel`. In list layout the block is rendered as it is. Its row or block carries
   * `data-spanning`. Absent, every line is the caller's cells, as before.
   */
  isSpanning?: (line: TLine) => boolean;
  /**
   * `specs/208-quote-line-editing/` (contracts/admin-ui.md §2a) — table layout: the caller renders
   * the `<table>` itself, in its own container, from the editor's `header` (the `<thead>`, absent
   * without `tableHeader`) and `body` (the row groups). Use it when the table scrolls inside a
   * container the caller measures (sticky columns, edge shadows): the kit's `Table` wrapper would
   * be a second scroll container. Absent, the editor renders the kit's `Table`, as before.
   */
  renderTable?: (parts: { header: ReactNode; body: ReactNode }) => ReactNode;
  /**
   * Table layout: each line's row is named by `getLineLabel` (`aria-label` on the `<tr>`), so a
   * screen reader names the line as it enters the row. Absent, rows are unnamed, as before.
   */
  labelRows?: boolean;
  /**
   * Table layout: a class for a wrapper around the content of every spanning row the editor
   * renders itself — a section heading, the empty-group hint, the summary and the footer — e.g. to
   * keep it in view while the table scrolls sideways. Absent, no wrapper, as before.
   */
  spanContentClassName?: string;
  /**
   * `specs/208-quote-line-editing/` (FR-020, FR-022) — with no group, the bare list's lines are
   * reorderable too: each gets the same handle (pointer drag, keyboard on the handle, the same
   * announcements and instructions) and no *Move to group* menu, there being no group to move to.
   * Absent, a list with no group has no handle, as before.
   */
  reorderUngrouped?: boolean;
  /**
   * `specs/208-quote-line-editing/` (contracts/admin-ui.md §2a) — table layout: a second row
   * directly below a line's row, one cell spanning `columnCount`, holding what this returns (e.g. a
   * field too wide for a column). It belongs to its line: it moves, drags and is deleted with it and
   * accepts the same drops. It is not named (two rows of one name would be ambiguous): what it holds
   * names the line, e.g. a field labelled with the line's name. `null` = no
   * second row for that line; a spanning line never gets one. List layout: rendered in the line's
   * block, under `renderLine`. Absent, one row per line, as before.
   */
  renderLineDetail?: (line: TLine) => ReactNode;
  /**
   * `specs/208-quote-line-editing/` (WCAG 2.5.7) — a single-pointer alternative to dragging a line
   * within the list, touch included: the line's menu (`moveMenu`) offers *Move up* and *Move down*
   * (`labels.moveLineUp` / `moveLineDown`, the trigger named by `labels.moveLine`), with and without
   * groups, before the groups to move to. A step crosses into the neighbouring section as the
   * keyboard move does, is announced as it is (`itemMoved`, `atStart` / `atEnd`), is disabled at
   * the list's ends, and leaves focus on the line's menu trigger. Without groups it needs
   * `reorderUngrouped`. Absent, the menu is *Move to group* alone, as before.
   *
   * With `renderLineDetail`, both rows of a line being dragged are shaded (`data-dragging`); and with
   * `reorderUngrouped` and no group, a drop zone after the last line (`labels.dropAtEnd`) shows while
   * a line is dragged, so a pointer can put a line last.
   *
   * A pointer drop onto a line lands after it when the line is dragged downwards and before it
   * when dragged upwards (`useGroupedReorder`'s `directionalDrop`), so a drop onto the line
   * directly below moves it; the drop mark is drawn on the side the line will land.
   */
  stepMoves?: boolean;
  /**
   * `specs/208-quote-line-editing/` — `false` makes each line's menu non-modal: opening it locks
   * neither the page's scroll nor the pointer outside it, so a page scrolled down does not jump
   * (a scroll lock on a page whose root clips horizontally reset it to the top). The first press
   * outside the open menu, the trigger included, only closes it and returns focus to the trigger:
   * it activates nothing under it (`RowActionMenu`'s `modal`). Escape, the arrow keys and the
   * deferred item actions work as before. Absent, modal, as before.
   */
  lineMenuModal?: boolean;
  /** A fresh key for a new group. Defaults to a counter. */
  createGroupKey?: () => string;
  labels: LineGroupsEditorLabels;
  className?: string;
}

const UNGROUPED = '__ungrouped__';
/** `focusKey` for *Add group* (no group key can collide: keys of groups are the caller's). */
const ADD_GROUP_FOCUS = '\u0000add-group';

interface Section<TLine> extends LineGroupsEditorSection {
  /** The reorder model's key. */
  modelKey: string;
  lines: TLine[];
}

function sectionsOf<TLine extends LineGroupsEditorLine>(
  groups: readonly LineGroupsEditorGroup[],
  lines: readonly TLine[],
): Section<TLine>[] {
  const known = new Set(groups.map((group) => group.key));
  const grouped: Section<TLine>[] = groups.map((group) => ({
    kind: 'group',
    key: group.key,
    name: group.name,
    modelKey: group.key,
    lines: lines.filter((line) => line.groupKey === group.key),
  }));
  const ungrouped: Section<TLine> = {
    kind: 'ungrouped',
    key: null,
    name: null,
    modelKey: UNGROUPED,
    lines: lines.filter((line) => line.groupKey === null || !known.has(line.groupKey)),
  };
  return [...grouped, ungrouped];
}

/** Flatten sections back to the display order, each line carrying its section's key. */
function flatten<TLine extends LineGroupsEditorLine>(sections: readonly Section<TLine>[]): TLine[] {
  return sections.flatMap((section) =>
    section.lines.map((line) => (line.groupKey === section.key ? line : { ...line, groupKey: section.key })),
  );
}

export function LineGroupsEditor<TLine extends LineGroupsEditorLine>(
  props: LineGroupsEditorProps<TLine>,
): ReactNode {
  const {
    groups,
    lines,
    onChange,
    getLineLabel,
    renderLine,
    renderSummary,
    renderSectionFooter,
    readOnly = false,
    disabled = false,
    maxGroups = LINE_GROUP_LIMITS.maxGroups,
    labels,
    className,
  } = props;
  const baseId = useId();
  const instructionsId = `${baseId}-instructions`;
  const limitId = `${baseId}-limit`;
  const counter = useRef(0);
  const createGroupKey = props.createGroupKey ?? ((): string => `group-${(counter.current += 1)}`);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const nameRefs = useRef(new Map<string, HTMLInputElement | null>());

  const sections = useMemo(() => sectionsOf(groups, lines), [groups, lines]);
  /** Each line's place in the order of every section, read once per render rather than per line. */
  const flatOrder = useMemo(() => {
    const keys = sections.flatMap((section) => section.lines.map((line) => line.key));
    return { length: keys.length, indexOf: new Map(keys.map((key, index) => [key, index])) };
  }, [sections]);
  const lineByKey = useMemo(() => new Map(lines.map((line) => [line.key, line])), [lines]);
  const grouped = groups.length > 0;

  const commit = (next: Section<TLine>[]): void => {
    onChange({
      groups: next.filter((section) => section.kind === 'group').map((section) => ({ key: section.key!, name: section.name! })),
      lines: flatten(next),
    });
  };

  const reorder = useGroupedReorder({
    model: {
      sections: sections.map((section) => ({
        key: section.modelKey,
        fixed: section.kind === 'ungrouped',
        itemIds: section.lines.map((line) => line.key),
      })),
    },
    getItemLabel: (key) => {
      const line = lineByKey.get(key);
      return line ? getLineLabel(line) : key;
    },
    getSectionLabel: (key) =>
      key === UNGROUPED ? labels.ungrouped : (sections.find((section) => section.modelKey === key)?.name ?? '') || labels.groupName,
    onMoveItem: (id, toSectionKey, toIndex) => {
      const line = lineByKey.get(id);
      if (!line) return;
      const next = sections.map((section) => ({ ...section, lines: section.lines.filter((l) => l.key !== id) }));
      const target = next.find((section) => section.modelKey === toSectionKey);
      if (!target) return;
      target.lines.splice(toIndex, 0, line);
      commit(next);
    },
    onMoveSection: (key, toIndex) => {
      const groupSections = sections.filter((section) => section.kind === 'group');
      const from = groupSections.findIndex((section) => section.modelKey === key);
      if (from < 0) return;
      const [moved] = groupSections.splice(from, 1);
      groupSections.splice(toIndex, 0, moved!);
      commit([...groupSections, sections[sections.length - 1]!]);
    },
    labels: labels.reorder,
    disabled: disabled || readOnly,
    instructionsId,
    directionalDrop: props.stepMoves === true,
  });

  // A step move or a *Move to group* (`stepMoves`) re-orders the rows: focus stays on, or returns
  // to, the moved line's menu trigger.
  const [focusMenuKey, setFocusMenuKey] = useState<string | null>(null);
  useEffect(() => {
    if (focusMenuKey === null) return;
    setFocusMenuKey(null);
    const trigger = document.querySelector<HTMLElement>(`[data-line-menu="${CSS.escape(focusMenuKey)}"] button`);
    if (trigger && document.activeElement !== trigger) trigger.focus();
  }, [focusMenuKey, lines]);

  // Focus a group's name field once it exists (after *Add group*, or the neighbour of a deleted
  // group); `ADD_GROUP_FOCUS` is *Add group* itself (the last group deleted).
  const addGroupRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusKey === null) return;
    const target = focusKey === ADD_GROUP_FOCUS ? addGroupRef.current : nameRefs.current.get(focusKey);
    if (target) {
      target.focus();
      setFocusKey(null);
    }
  }, [focusKey, groups]);

  const addGroup = (): void => {
    const key = createGroupKey();
    onChange({ groups: [...groups.map((group) => ({ ...group })), { key, name: '' }], lines: [...lines] });
    setFocusKey(key);
  };

  const renameGroup = (key: string, name: string): void => {
    onChange({
      groups: groups.map((group) => (group.key === key ? { ...group, name } : { ...group })),
      lines: [...lines],
    });
  };

  const deleteGroup = (key: string): void => {
    const deleted = sections.find((section) => section.key === key);
    if (!deleted) return;
    const rest = sections.filter((section) => section.key !== key);
    const ungrouped = rest[rest.length - 1]!;
    // Nothing is lost: the lines join the ungrouped section, in their order.
    rest[rest.length - 1] = { ...ungrouped, lines: [...ungrouped.lines, ...deleted.lines] };
    commit(rest);
    reorder.announce(labels.deletedAnnouncement({ name: deleted.name || labels.groupName }));
    // Focus would fall to `body` with the deleted heading: the next group's name, else the
    // previous one's, else *Add group*.
    const groupKeys = groups.map((group) => group.key);
    const at = groupKeys.indexOf(key);
    setFocusKey(groupKeys[at + 1] ?? groupKeys[at - 1] ?? ADD_GROUP_FOCUS);
  };

  const tableLayout = props.layout === 'table';
  const columnCount = props.columnCount ?? 1;
  const addGroupButton = readOnly ? null : (
    <AddGroupButton
      buttonRef={addGroupRef}
      label={labels.addGroup}
      onClick={addGroup}
      disabled={disabled || groups.length >= maxGroups}
      limitId={limitId}
      limitText={groups.length >= maxGroups ? labels.limitReached({ max: maxGroups }) : null}
    />
  );

  const spanning = (line: TLine): boolean => props.isSpanning?.(line) === true;
  const spanningMark = (line: TLine): { 'data-spanning'?: '' } => (spanning(line) ? { 'data-spanning': '' } : {});
  const rowLabel = (line: TLine): { 'aria-label'?: string } =>
    tableLayout && props.labelRows ? { 'aria-label': getLineLabel(line) } : {};
  /** Table layout: a spanning row's content, wrapped when the caller asks. */
  const spanContent = (content: ReactNode): ReactNode =>
    props.spanContentClassName ? <div className={props.spanContentClassName}>{content}</div> : content;
  /** Table layout: the kit's table, or the caller's (`renderTable`). */
  const tableOf = (body: ReactNode): ReactNode => {
    const header = props.tableHeader ? <TableHeader>{props.tableHeader}</TableHeader> : null;
    if (props.renderTable) return props.renderTable({ header, body });
    return (
      <Table>
        {header}
        {body}
      </Table>
    );
  };
  /** Table layout: the caller's cells, or a spanning line's content in one unpadded full-width cell. */
  const lineCells = (line: TLine, slots: LineGroupsEditorLineSlots): ReactNode =>
    spanning(line) ? (
      <TableCell colSpan={columnCount} className="p-0">
        {renderLine(line, slots)}
      </TableCell>
    ) : (
      renderLine(line, slots)
    );

  /** A line's handle, while its lines may move. */
  const handleOf = (line: TLine): ReactNode => {
    const named = props.getLineMoveLabels?.(line)?.handle;
    return (
      <button
        {...reorder.getItemHandleProps(line.key)}
        {...(named !== undefined ? { 'aria-label': named } : {})}
        className="inline-flex h-8 w-6 cursor-grab items-center justify-center rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
      >
        {GRIP_ICON}
      </button>
    );
  };
  /**
   * A line's menu: *Move up* / *Move down* with `stepMoves`, then the other sections to move it to
   * (`null` without groups). `null` when it would be empty.
   */
  const lineMenu = (line: TLine, targets: readonly Section<TLine>[] | null): ReactNode => {
    const steps = props.stepMoves === true;
    if (!steps && (targets === null || targets.length === 0)) return null;
    const name = getLineLabel(line);
    const at = flatOrder.indexOf.get(line.key) ?? -1;
    const step = (delta: -1 | 1): void => {
      reorder.moveItemBy(line.key, delta);
      setFocusMenuKey(line.key);
    };
    return (
      <span data-line-menu={line.key} className="contents">
        <RowActionMenu
          label={
            props.getLineMoveLabels?.(line)?.menu ??
            (steps && labels.moveLine ? labels.moveLine({ name }) : labels.moveToGroup({ name }))
          }
          disabled={disabled}
          {...(props.lineMenuModal === false ? { modal: false } : {})}
        >
          {steps ? (
            <>
              <RowActionMenuItem disabled={at <= 0} onSelect={(): void => step(-1)}>
                {labels.moveLineUp}
              </RowActionMenuItem>
              <RowActionMenuItem disabled={at < 0 || at >= flatOrder.length - 1} onSelect={(): void => step(1)}>
                {labels.moveLineDown}
              </RowActionMenuItem>
              {targets !== null && targets.length > 0 ? <RowActionMenuSeparator /> : null}
            </>
          ) : null}
          {(targets ?? []).map((target) => (
            <RowActionMenuItem
              key={target.modelKey}
              onSelect={(): void => {
                reorder.moveItemTo(line.key, target.modelKey);
                // With `stepMoves` the moved line's row is rebuilt in its new section: its menu
                // trigger takes the focus back, as after a step (the order screens keep theirs).
                if (steps) setFocusMenuKey(line.key);
              }}
            >
              {target.kind === 'group' ? target.name || labels.groupName : labels.ungrouped}
            </RowActionMenuItem>
          ))}
        </RowActionMenu>
      </span>
    );
  };
  /**
   * Where a line dragged over `line` lands: before it, or (`stepMoves`, dragged downwards) after
   * it. `null` while it is not the drop target.
   */
  const dropSide = (line: TLine): 'before' | 'after' | null => {
    if (reorder.dropTarget !== line.key) return null;
    if (props.stepMoves !== true || reorder.draggingItemId === null) return 'before';
    return (flatOrder.indexOf.get(reorder.draggingItemId) ?? -1) < (flatOrder.indexOf.get(line.key) ?? -1) ? 'after' : 'before';
  };
  /** The drop mark on a line's row (table layout): the top edge, or the bottom one of its last row. */
  const rowDropMark = (line: TLine, hasDetail: boolean, row: 'main' | 'detail'): string | false => {
    const side = dropSide(line);
    if (side === 'before') return row === 'main' && 'border-t-2 border-t-ring';
    if (side === 'after') return (hasDetail ? row === 'detail' : row === 'main') && 'border-b-2 border-b-ring';
    return false;
  };
  /** The drop mark on a line's block (list layout). */
  const blockDropMark = (line: TLine): string | false => {
    const side = dropSide(line);
    return side === 'before' ? 'border-t-2 border-ring' : side === 'after' ? 'border-b-2 border-ring' : false;
  };
  /** With `renderLineDetail`: both rows (or the block) of the line being dragged are shaded. */
  const draggingMark = (line: TLine): { 'data-dragging'?: '' } =>
    props.renderLineDetail && reorder.draggingItemId === line.key ? { 'data-dragging': '' } : {};
  const DRAGGING_SHADE = 'data-[dragging]:bg-muted data-[dragging]:opacity-60';
  /** Table layout: the line's second row (`renderLineDetail`), sharing its line's drag and drop. */
  const detailRow = (detail: ReactNode, itemProps: object, line: TLine): ReactNode =>
    detail === null || detail === undefined ? null : (
      <TableRow
        data-line-detail=""
        {...itemProps}
        {...draggingMark(line)}
        className={cn(DRAGGING_SHADE, rowDropMark(line, true, 'detail'))}
      >
        <TableCell colSpan={columnCount} className="pt-0">
          {detail}
        </TableCell>
      </TableRow>
    );
  const detailOf = (line: TLine): ReactNode =>
    props.renderLineDetail && !spanning(line) ? props.renderLineDetail(line) : null;
  /** List layout: the line's block content, its detail under it. */
  const blockOf = (line: TLine, slots: LineGroupsEditorLineSlots): ReactNode => {
    const detail = detailOf(line);
    return detail === null || detail === undefined ? (
      renderLine(line, slots)
    ) : (
      <>
        {renderLine(line, slots)}
        {detail}
      </>
    );
  };

  if (!grouped) {
    const movable = props.reorderUngrouped === true && !readOnly;
    const bare = lines.map((line) => {
      const slots: LineGroupsEditorLineSlots = {
        handle: movable ? handleOf(line) : null,
        moveMenu: movable ? lineMenu(line, null) : null,
      };
      const itemProps = movable ? reorder.getItemProps(line.key) : {};
      const detail = tableLayout ? detailOf(line) : null;
      return tableLayout ? (
        <Fragment key={line.key}>
          <TableRow
            {...itemProps}
            {...spanningMark(line)}
            {...rowLabel(line)}
            {...draggingMark(line)}
            className={cn(detail != null && 'border-b-0', movable && rowDropMark(line, detail != null, 'main'), DRAGGING_SHADE)}
          >
            {lineCells(line, slots)}
          </TableRow>
          {detailRow(detail, itemProps, line)}
        </Fragment>
      ) : (
        <div
          key={line.key}
          {...itemProps}
          {...spanningMark(line)}
          {...draggingMark(line)}
          className={cn(movable && blockDropMark(line), DRAGGING_SHADE)}
        >
          {blockOf(line, slots)}
        </div>
      );
    });
    // A drop lands before the line it is dropped on: this zone, after the last line, is how a
    // pointer puts a line last. It shows only while a line is dragged.
    const endZoneProps = reorder.getSectionProps(UNGROUPED);
    const endTarget = reorder.dropTarget === `section:${UNGROUPED}`;
    const endZoneClass = cn(
      'border-2 border-dashed text-center text-xs text-muted-foreground',
      endTarget ? 'border-ring bg-muted' : 'border-border',
    );
    const endZone =
      movable && reorder.draggingItemId !== null ? (
        tableLayout ? (
          <TableRow data-drop-end="" {...endZoneProps} className="hover:bg-transparent">
            <TableCell colSpan={columnCount} className={endZoneClass}>
              {spanContent(labels.dropAtEnd ?? '')}
            </TableCell>
          </TableRow>
        ) : (
          <div data-drop-end="" {...endZoneProps} className={cn('rounded p-3', endZoneClass)}>
            {labels.dropAtEnd ?? ''}
          </div>
        )
      ) : null;
    return (
      <div className={cn('space-y-2', className)}>
        <ReorderAnnouncer
          message={reorder.announcement}
          {...(labels.instructions !== undefined && movable ? { instructions: labels.instructions, instructionsId } : {})}
        />
        {tableLayout ? (
          tableOf(
            <TableBody>
              {bare}
              {endZone}
            </TableBody>,
          )
        ) : (
          <>
            {bare}
            {endZone}
          </>
        )}
        {addGroupButton}
      </div>
    );
  }

  const visible = readOnly
    ? sections.filter((section) => section.lines.length > 0)
    : sections;
  const groupCount = sections.length - 1;

  /** A section's heading: the group's controls while editing, its name otherwise. */
  const sectionHeading = (section: Section<TLine>): ReactNode => {
    const groupIndex = sections.indexOf(section);
    const displayName = section.kind === 'group' ? section.name || labels.groupName : labels.ungrouped;
    if (section.kind !== 'group' || readOnly) {
      return tableLayout ? displayName : <h3 className="text-sm font-semibold">{displayName}</h3>;
    }
    const nameInvalid = section.name!.trim() === '' && touched.has(section.key!);
    const errorId = `${baseId}-error-${section.modelKey}`;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button
          {...reorder.getSectionHandleProps(section.modelKey)}
          className="inline-flex h-8 w-6 cursor-grab items-center justify-center rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
        >
          {GRIP_ICON}
        </button>
        <div className="min-w-48 flex-1 space-y-1">
          <Input
            ref={(element): void => {
              nameRefs.current.set(section.key!, element);
            }}
            aria-label={labels.groupName}
            placeholder={labels.groupNamePlaceholder}
            required
            maxLength={LINE_GROUP_LIMITS.maxNameLength}
            value={section.name!}
            disabled={disabled}
            aria-invalid={nameInvalid ? true : undefined}
            aria-describedby={nameInvalid ? errorId : undefined}
            onChange={(event): void => renameGroup(section.key!, event.target.value)}
            onBlur={(): void => setTouched((current) => new Set([...current, section.key!]))}
            className="font-medium"
          />
          {nameInvalid ? (
            <p id={errorId} className="text-xs font-normal text-destructive">
              {labels.nameRequired}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('h-8 w-8', COARSE_POINTER_ICON_HIT_AREA)}
          aria-label={labels.moveGroupUp({ name: displayName })}
          disabled={disabled || groupIndex === 0}
          onClick={(): void => reorder.moveSectionBy(section.modelKey, -1)}
        >
          <ChevronUp aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('h-8 w-8', COARSE_POINTER_ICON_HIT_AREA)}
          aria-label={labels.moveGroupDown({ name: displayName })}
          disabled={disabled || groupIndex === groupCount - 1}
          onClick={(): void => reorder.moveSectionBy(section.modelKey, 1)}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('h-8 w-8 text-destructive', COARSE_POINTER_ICON_HIT_AREA)}
          aria-label={labels.deleteGroup({ name: displayName })}
          disabled={disabled}
          onClick={(): void => deleteGroup(section.key!)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    );
  };

  /** A line's handle and *Move to group* menu, while editing. */
  const lineSlots = (section: Section<TLine>, line: TLine): LineGroupsEditorLineSlots => {
    if (readOnly) return { handle: null, moveMenu: null };
    const targets = sections.filter((candidate) => candidate !== section);
    return { handle: handleOf(line), moveMenu: lineMenu(line, targets) };
  };

  /** Whether a pointer drag is over this section's drop area. */
  const isSectionTarget = (section: Section<TLine>): boolean => reorder.dropTarget === `section:${section.modelKey}`;

  const displayNameOf = (section: Section<TLine>): string =>
    section.kind === 'group' ? section.name || labels.groupName : labels.ungrouped;

  if (tableLayout) {
    return (
      <div className={cn('space-y-2', className)}>
        <ReorderAnnouncer
          message={reorder.announcement}
          {...(labels.instructions !== undefined && !readOnly ? { instructions: labels.instructions, instructionsId } : {})}
        />
        {tableOf(
          visible.map((section) => (
            <TableBody
              key={section.modelKey}
              aria-label={displayNameOf(section)}
              className={cn(isSectionTarget(section) && 'outline outline-2 outline-ring')}
              {...(readOnly ? {} : reorder.getSectionProps(section.modelKey))}
            >
              <TableRow
                className="bg-muted/40 hover:bg-muted/40"
                {...(readOnly ? {} : reorder.getSectionHeadingProps(section.modelKey))}
              >
                <TableHead colSpan={columnCount} scope="colgroup" className="h-auto py-2 text-foreground">
                  {spanContent(sectionHeading(section))}
                </TableHead>
              </TableRow>
              {section.lines.length === 0 ? (
                readOnly ? null : (
                  <TableRow>
                    <TableCell colSpan={columnCount} className="text-center text-xs text-muted-foreground">
                      {spanContent(labels.emptyGroup)}
                    </TableCell>
                  </TableRow>
                )
              ) : (
                section.lines.map((line) => {
                  const itemProps = readOnly ? {} : reorder.getItemProps(line.key);
                  const detail = detailOf(line);
                  return (
                    <Fragment key={line.key}>
                      <TableRow
                        {...itemProps}
                        {...spanningMark(line)}
                        {...rowLabel(line)}
                        {...draggingMark(line)}
                        className={cn(
                          detail != null && 'border-b-0',
                          rowDropMark(line, detail != null, 'main'),
                          DRAGGING_SHADE,
                        )}
                      >
                        {lineCells(line, lineSlots(section, line))}
                      </TableRow>
                      {detailRow(detail, itemProps, line)}
                    </Fragment>
                  );
                })
              )}
              {renderSummary ? (
                <TableRow>
                  <TableCell colSpan={columnCount}>{spanContent(renderSummary(section.lines, toPublic(section)))}</TableCell>
                </TableRow>
              ) : null}
              {!readOnly && renderSectionFooter ? (
                <TableRow>
                  <TableCell colSpan={columnCount}>{spanContent(renderSectionFooter(toPublic(section)))}</TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          )),
        )}
        {addGroupButton}
      </div>
    );
  }

  return (
    <div className={cn('space-y-4', className)}>
      <ReorderAnnouncer
        message={reorder.announcement}
        {...(labels.instructions !== undefined && !readOnly ? { instructions: labels.instructions, instructionsId } : {})}
      />
      {visible.map((section) => (
        <section
          key={section.modelKey}
          aria-label={displayNameOf(section)}
          className={cn(
            'rounded-md border p-3',
            section.kind === 'ungrouped' && 'border-dashed',
            isSectionTarget(section) && 'ring-2 ring-ring',
          )}
          {...(readOnly ? {} : reorder.getSectionProps(section.modelKey))}
        >
          <div className="mb-2" {...(readOnly ? {} : reorder.getSectionHeadingProps(section.modelKey))}>
            {sectionHeading(section)}
          </div>
          {section.lines.length === 0 ? (
            readOnly ? null : (
              <p className="rounded border border-dashed p-3 text-center text-xs text-muted-foreground">
                {labels.emptyGroup}
              </p>
            )
          ) : (
            <div className="space-y-2">
              {section.lines.map((line) => (
                <div
                  key={line.key}
                  {...(readOnly ? {} : reorder.getItemProps(line.key))}
                  {...spanningMark(line)}
                  {...draggingMark(line)}
                  className={cn(blockDropMark(line), DRAGGING_SHADE)}
                >
                  {blockOf(line, lineSlots(section, line))}
                </div>
              ))}
            </div>
          )}
          {renderSummary ? <div className="mt-2">{renderSummary(section.lines, toPublic(section))}</div> : null}
          {!readOnly && renderSectionFooter ? <div className="mt-2">{renderSectionFooter(toPublic(section))}</div> : null}
        </section>
      ))}
      {addGroupButton}
    </div>
  );
}

function toPublic(section: LineGroupsEditorSection): LineGroupsEditorSection {
  return { kind: section.kind, key: section.key, name: section.name };
}

function AddGroupButton(props: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  label: string;
  onClick: () => void;
  disabled: boolean;
  limitId: string;
  limitText: string | null;
}): ReactNode {
  return (
    <div className="space-y-1">
      <Button
        ref={props.buttonRef}
        type="button"
        variant="outline"
        size="sm"
        onClick={props.onClick}
        disabled={props.disabled}
        aria-describedby={props.limitText !== null ? props.limitId : undefined}
      >
        {props.label}
      </Button>
      {props.limitText !== null ? (
        <p id={props.limitId} className="text-xs text-muted-foreground">
          {props.limitText}
        </p>
      ) : null}
    </div>
  );
}
