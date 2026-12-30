import { useCallback, useMemo, useRef } from 'react';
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
   * Remember the preference as it is now; the answer puts exactly that back —
   * none stays none, an own layout stays that one, unavailable ids and all — and
   * writes nothing when nothing changed. For a keyboard move cancelled with Escape.
   */
  checkpoint(): () => void;
}

/**
 * `specs/227-list-layouts/` research R2 — the reader's layout of one list.
 *
 * Read synchronously from the preferences store in the first render, so the
 * list never flashes another layout first (FR-011). A change is drawn at once
 * and saved in the background; a failed save keeps it for the session and the
 * shell's notice says it was not remembered.
 */
export function useListLayout<T>(options: UseListLayoutOptions<T>): ListLayout<T> {
  const { listId, columns } = options;
  const [stored, setStored] = useListLayoutPreference(listId);
  const resolved = useMemo(() => resolveLayout(columns, stored), [columns, stored]);
  const change = useCallback(
    (ids: readonly string[]) => {
      const next = nextStoredLayout(stored, columns, ids);
      // An empty layout is refused by the server and means nothing; the dialog never offers it.
      if (next.length > 0) setStored(next);
    },
    [setStored, stored, columns],
  );
  const restoreDefault = useCallback(() => setStored(null), [setStored]);
  // What the store holds now, for a checkpoint taken in an earlier render.
  const latest = useRef(stored);
  latest.current = stored;
  const checkpoint = useCallback(() => {
    const before = stored;
    return (): void => {
      const now = latest.current;
      const same = now === before || (now !== null && before !== null && now.join('\n') === before.join('\n'));
      if (!same) setStored(before);
    };
  }, [setStored, stored]);
  return useMemo(
    () => ({ ...resolved, change, restoreDefault, checkpoint }),
    [resolved, change, restoreDefault, checkpoint],
  );
}
