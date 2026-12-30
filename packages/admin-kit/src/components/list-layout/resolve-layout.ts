import { ADMIN_LIST_LAYOUT_COLUMNS_MAX } from '@endora-commerce/contracts';
import type { ResponsiveColumn } from '../ResponsiveTable.js';

/**
 * `specs/227-list-layouts/` research R1, R2 — which columns a list draws, and
 * what it stores after a change. Pure, so every rule is proven without React.
 *
 * A layout is an ordered list of column ids. Two sets meet here: the ids a
 * stored layout names, and the columns this reader is **offered** now. An
 * offered id missing from the layout is *hidden*; an id in the layout that is
 * not offered is *unavailable* (a module off, a permission missing, a mark
 * removed). An unavailable id is never drawn and never lost: it is kept behind
 * the neighbour it followed, so it returns when the column does (FR-005).
 *
 * Structural columns (row selection, row actions) and contextual ones are not
 * inputs (FR-008): the screen composes them around what this answers.
 */

/** A column a layout may hold. */
export interface LayoutColumn<T> extends ResponsiveColumn<T> {
  /** Plain text for the dialog and its announcements; `header` may be a node. */
  label: string;
  /** Part of the built-in layout. The array's order is the built-in order. */
  builtIn: boolean;
  /** Names the record and links to it: always shown, can be moved (FR-007). */
  identifying?: boolean;
}

/** One row of the layout dialog. */
export interface ListLayoutEntry {
  id: string;
  label: string;
  shown: boolean;
  identifying: boolean;
}

export type ListLayoutSource = 'own' | 'built-in';

export interface ResolvedLayout<T> {
  /** To draw, in order. */
  columns: ResponsiveColumn<T>[];
  source: ListLayoutSource;
  /** The ids drawn, in order. */
  shown: readonly string[];
  /** Shown columns in order, then the others in built-in order. */
  entries: readonly ListLayoutEntry[];
}

function strip<T>(column: LayoutColumn<T>, ownLayout: boolean): ResponsiveColumn<T> {
  const { label: _label, builtIn: _builtIn, identifying: _identifying, ...drawn } = column;
  // In an own layout every chosen column is on the phone card: a person who
  // added one and does not see it would take the control for broken (R2).
  if (ownLayout && drawn.hideOnMobile) return { ...drawn, hideOnMobile: false };
  return drawn;
}

/**
 * The layout to draw: the own one when it names at least one offered column,
 * else the built-in one (FR-002). An identifying column the stored layout
 * lacks is drawn first (FR-007).
 */
export function resolveLayout<T>(
  offered: readonly LayoutColumn<T>[],
  stored: readonly string[] | null,
): ResolvedLayout<T> {
  const byId = new Map(offered.map((column) => [column.id, column]));
  const fromStore = (stored ?? []).filter((id) => byId.has(id));
  const source: ListLayoutSource = fromStore.length > 0 ? 'own' : 'built-in';
  let shown = source === 'own' ? fromStore : offered.filter((c) => c.builtIn).map((c) => c.id);
  const missingIdentifying = offered
    .filter((c) => c.identifying && !shown.includes(c.id))
    .map((c) => c.id);
  shown = [...missingIdentifying, ...shown];
  const shownSet = new Set(shown);
  const columns = shown.map((id) => strip(byId.get(id)!, source === 'own'));
  const entry = (column: LayoutColumn<T>, isShown: boolean): ListLayoutEntry => ({
    id: column.id,
    label: column.label,
    shown: isShown,
    identifying: column.identifying === true,
  });
  const entries = [
    ...shown.map((id) => entry(byId.get(id)!, true)),
    ...offered.filter((c) => !shownSet.has(c.id)).map((c) => entry(c, false)),
  ];
  return { columns, source, shown, entries };
}

/**
 * What to store after the reader chose `nextShown` (offered ids, in order).
 *
 * Every unavailable id of `stored` is put back behind the stored neighbour it
 * followed — the nearest earlier one that is still in the result — or at the
 * front when none is. A hidden offered id is not kept. Past 100 ids,
 * unavailable ones are dropped first, the last ones first.
 */
export function nextStoredLayout<T>(
  stored: readonly string[] | null,
  offered: readonly LayoutColumn<T>[],
  nextShown: readonly string[],
): string[] {
  const offeredIds = new Set(offered.map((column) => column.id));
  const result = nextShown.filter((id, index) => offeredIds.has(id) && nextShown.indexOf(id) === index);
  const unavailable: string[] = [];
  const previous = stored ?? [];
  previous.forEach((id, index) => {
    if (offeredIds.has(id) || result.includes(id)) return;
    let at = 0;
    for (let back = index - 1; back >= 0; back -= 1) {
      const anchor = result.indexOf(previous[back]!);
      if (anchor >= 0) {
        at = anchor + 1;
        break;
      }
    }
    result.splice(at, 0, id);
    unavailable.push(id);
  });
  while (result.length > ADMIN_LIST_LAYOUT_COLUMNS_MAX && unavailable.length > 0) {
    result.splice(result.lastIndexOf(unavailable.pop()!), 1);
  }
  return result.slice(0, ADMIN_LIST_LAYOUT_COLUMNS_MAX);
}

/**
 * A contextual column — one a filter brings with it — composed into the drawn
 * columns: after `afterId`, or last when that column is hidden (FR-008).
 */
export function withContextualColumn<T>(
  columns: readonly ResponsiveColumn<T>[],
  column: ResponsiveColumn<T>,
  afterId: string,
): ResponsiveColumn<T>[] {
  const at = columns.findIndex((c) => c.id === afterId);
  if (at < 0) return [...columns, column];
  return [...columns.slice(0, at + 1), column, ...columns.slice(at + 1)];
}
