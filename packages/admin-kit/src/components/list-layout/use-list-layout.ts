import { useCallback, useMemo, useRef, useState } from 'react';
import { useListLayoutPreference } from '../../lib/admin-preferences/use-admin-preference.js';
import { nextStoredLayout, resolveLayout, type LayoutColumn, type ResolvedLayout } from './resolve-layout.js';

export interface UseListLayoutOptions<T> {
  /** The list's preference id (`organizations`, `orders`, `quote-requests`, `projects-list`). */
  listId: string;
  /**
   * Only what a layout may hold, and only what this reader is offered now; in
   * built-in order. Never row selection, row actions or a contextual column
   * (FR-008). Keep the array stable between renders.
   */
  columns: readonly LayoutColumn<T>[];
}

export interface ListLayout<T> extends ResolvedLayout<T> {
  /** Store `ids` (offered ids, in order) as the own layout, at once. */
  change(ids: readonly string[]): void;
  /** Forget the own layout: the built-in one applies again (FR-004). */
  restoreDefault(): void;
  /**
   * Draw `ids` (offered ids, in order) instead of the stored layout, storing
   * nothing — a column held by the keyboard; `null` ends it. The preview is
   * bound to the stored layout and the offered column ids as they were at the
   * first call: once either differs in content (a load, a refetch, another
   * device, a column offered or withdrawn), the preview is void for good and
   * the stored layout is drawn again. A new `columns` array with the same ids
   * keeps it.
   */
  preview(ids: readonly string[] | null): void;
  /** A preview is set and still bound to the stored layout. */
  previewing: boolean;
}

interface Preview {
  ids: readonly string[];
  /** The stored layout and the offered ids the preview started from, by content. */
  base: string;
}

/** What a preview is bound to: the stored layout and the offered ids, by content. */
function bindingOf(stored: readonly string[] | null, offeredIds: readonly string[]): string {
  return JSON.stringify([stored, offeredIds]);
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
  const [stored, setStored] = useListLayoutPreference(listId);
  // What the store holds now: two changes in one event build on each other, not on this render.
  const latest = useRef(stored);
  latest.current = stored;
  const offeredIds = useMemo(() => columns.map((column) => column.id), [columns]);
  const latestOffered = useRef(offeredIds);
  latestOffered.current = offeredIds;
  const [shownPreview, setPreview] = useState<Preview | null>(null);
  const previewing = shownPreview !== null && shownPreview.base === bindingOf(stored, offeredIds);
  // The stored layout or the offered columns moved under the preview: void it, so it never comes back.
  if (shownPreview !== null && !previewing) setPreview(null);
  const storedLayout = useMemo(() => resolveLayout(columns, stored), [columns, stored]);
  const resolved = useMemo(() => {
    if (!previewing || shownPreview.ids.join('\n') === storedLayout.shown.join('\n')) return storedLayout;
    return resolveLayout(columns, nextStoredLayout(stored, columns, shownPreview.ids));
  }, [previewing, shownPreview, storedLayout, columns, stored]);
  const change = useCallback(
    (ids: readonly string[]) => {
      const next = nextStoredLayout(latest.current, columns, ids);
      // An empty layout is refused by the server and means nothing; the dialog never offers it.
      if (next.length === 0) return;
      setStored(next);
      latest.current = next;
    },
    [setStored, columns],
  );
  const restoreDefault = useCallback(() => {
    setStored(null);
    latest.current = null;
  }, [setStored]);
  const preview = useCallback((ids: readonly string[] | null) => {
    if (ids === null) setPreview(null);
    else setPreview((current) => ({ ids: [...ids], base: current?.base ?? bindingOf(latest.current, latestOffered.current) }));
  }, []);
  return useMemo(
    () => ({ ...resolved, change, restoreDefault, preview, previewing }),
    [resolved, change, restoreDefault, preview, previewing],
  );
}
