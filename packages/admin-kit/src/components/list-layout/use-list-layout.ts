import { useCallback, useMemo, useRef, useState } from 'react';
import { useListLayoutPreference } from '../../lib/admin-preferences/use-admin-preference.js';
import {
  nextStoredLayout,
  resolveLayout,
  type LayoutColumn,
  type ListLayoutView,
  type ResolvedLayout,
} from './resolve-layout.js';

export interface UseListLayoutOptions<T> {
  /** The list's preference id (`organizations`, `orders`, `quote-requests`, `projects-list`). */
  listId: string;
  /**
   * Only what a layout may hold, and only what this reader is offered now; in
   * built-in order. Never row selection, row actions or a contextual column
   * (FR-008). Keep the array stable between renders.
   */
  columns: readonly LayoutColumn<T>[];
  /**
   * The applied saved view's columns, or `null` (FR-014). While it names an
   * offered column it decides what is drawn; a change made meanwhile is kept
   * in memory and never stored, and is dropped once the view is cleared or
   * another one is applied — the screen passes a new object for each view it
   * applies. Keep the object stable while the same view stays applied.
   */
  view?: ListLayoutView | null;
}

export interface ListLayout<T> extends ResolvedLayout<T> {
  /**
   * Store `ids` (offered ids, in order) as the own layout, at once. While a
   * view decides the columns, draw them instead and store nothing (Q-15).
   */
  change(ids: readonly string[]): void;
  /** Forget the own layout: the built-in one applies again (FR-004). Nothing while a view decides. */
  restoreDefault(): void;
  /**
   * Draw `ids` (offered ids, in order) instead of the stored layout, storing
   * nothing — a column held by the keyboard; `null` ends it. The preview is
   * bound to the stored layout, the offered column ids and the applied view as
   * they were at the first call: once the first two differ in content (a load,
   * a refetch, another device, a column offered or withdrawn), the view is
   * another object (applied, cleared, another one applied) or a change was made
   * under it, the preview is void for good and the layout is drawn again. So a
   * drop after a view came or went never stores what the grab began on. A new
   * `columns` array with the same ids keeps it.
   */
  preview(ids: readonly string[] | null): void;
  /** A preview is set and still bound to the stored layout. */
  previewing: boolean;
}

interface Preview {
  ids: readonly string[];
  /** The stored layout, the offered ids and a change under a view the preview started from, by content. */
  base: string;
  /** The applied view it started under, by identity. */
  view: ListLayoutView | null;
}

/** A change made while `view` was applied: drawn until that view goes. */
interface ViewChange {
  view: ListLayoutView;
  ids: readonly string[];
}

/** What a preview is bound to, beside the view: the stored layout, the offered ids and a change under a view, by content. */
function bindingOf(
  stored: readonly string[] | null,
  offeredIds: readonly string[],
  viewChange: ViewChange | null,
): string {
  return JSON.stringify([stored, offeredIds, viewChange?.ids ?? null]);
}

/**
 * `specs/227-list-layouts/` research R2 — the reader's layout of one list.
 *
 * Read synchronously from the preferences store in the first render, so the
 * list never flashes another layout first (FR-011). A change is drawn at once
 * and saved in the background; a failed save keeps it for the session and the
 * shell's notice says it was not remembered. A preview is drawn and never saved.
 */
export function useListLayout<T>(options: UseListLayoutOptions<T>): ListLayout<T> {
  const { listId, columns } = options;
  const view = options.view ?? null;
  const [stored, setStored] = useListLayoutPreference(listId);
  // What the store holds now: two changes in one event build on each other, not on this render.
  const latest = useRef(stored);
  latest.current = stored;
  const offeredIds = useMemo(() => columns.map((column) => column.id), [columns]);
  const latestOffered = useRef(offeredIds);
  latestOffered.current = offeredIds;

  // A change made under the applied view lasts while that very view stays applied (Q-15).
  const [keptViewChange, setViewChange] = useState<ViewChange | null>(null);
  const viewChange = keptViewChange !== null && keptViewChange.view === view ? keptViewChange : null;
  if (keptViewChange !== null && viewChange === null) setViewChange(null);
  const latestView = useRef({ view, viewChange });
  latestView.current = { view, viewChange };
  const drawnView = useMemo<ListLayoutView | null>(
    () => (viewChange !== null ? { columns: viewChange.ids, ordered: true } : view),
    [view, viewChange],
  );

  const [shownPreview, setPreview] = useState<Preview | null>(null);
  const previewing =
    shownPreview !== null &&
    shownPreview.view === view &&
    shownPreview.base === bindingOf(stored, offeredIds, viewChange);
  // The stored layout, the offered columns or the view moved under the preview: void it, so it never comes back.
  if (shownPreview !== null && !previewing) setPreview(null);
  const storedLayout = useMemo(() => resolveLayout(columns, stored, drawnView), [columns, stored, drawnView]);
  const resolved = useMemo(() => {
    if (!previewing || shownPreview.ids.join('\n') === storedLayout.shown.join('\n')) return storedLayout;
    if (storedLayout.source === 'view') return resolveLayout(columns, stored, { columns: shownPreview.ids, ordered: true });
    return resolveLayout(columns, nextStoredLayout(stored, columns, shownPreview.ids));
  }, [previewing, shownPreview, storedLayout, columns, stored]);
  const source = storedLayout.source;
  const latestSource = useRef(source);
  latestSource.current = source;

  const change = useCallback(
    (ids: readonly string[]) => {
      const current = latestView.current;
      if (latestSource.current === 'view' && current.view !== null) {
        const offered = new Set(latestOffered.current);
        const kept = ids.filter((id, index) => offered.has(id) && ids.indexOf(id) === index);
        if (kept.length === 0) return;
        const next = { view: current.view, ids: kept };
        latestView.current = { ...current, viewChange: next };
        setViewChange(next);
        return;
      }
      const next = nextStoredLayout(latest.current, columns, ids);
      // An empty layout is refused by the server and means nothing; the dialog never offers it.
      if (next.length === 0) return;
      setStored(next);
      latest.current = next;
    },
    [setStored, columns],
  );
  const restoreDefault = useCallback(() => {
    // A view decides the columns now: the dialog offers no restore, and nothing here forgets the own layout.
    if (latestSource.current === 'view') return;
    setStored(null);
    latest.current = null;
  }, [setStored]);
  const preview = useCallback((ids: readonly string[] | null) => {
    if (ids === null) setPreview(null);
    else
      setPreview((current) => ({
        ids: [...ids],
        base: current?.base ?? bindingOf(latest.current, latestOffered.current, latestView.current.viewChange),
        view: current ? current.view : latestView.current.view,
      }));
  }, []);
  return useMemo(
    () => ({ ...resolved, change, restoreDefault, preview, previewing }),
    [resolved, change, restoreDefault, preview, previewing],
  );
}
