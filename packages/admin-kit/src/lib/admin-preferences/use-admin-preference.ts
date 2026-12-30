import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  ADMIN_LIST_VIEW_MODES,
  ADMIN_PANEL_STATES,
  ADMIN_PREFERENCES_DEFAULTS,
  type AdminListViewMode,
  type AdminPanelState,
  type AdminPanelWidthClass,
  type AdminPreferences,
} from '@endora-commerce/contracts';
import { useAdminPreferencesStore, useOptionalAdminPreferencesStore } from './AdminPreferencesProvider.js';
import type { AdminPreferencesStore, Availability, PreferencesSnapshot } from './store.js';

/** What a signed-out tree reads: the defaults, nothing saved. */
const SIGNED_OUT: PreferencesSnapshot = {
  values: ADMIN_PREFERENCES_DEFAULTS,
  availability: 'unavailable',
  unsavedNotice: false,
};
const noSubscription = (): (() => void) => () => undefined;
const signedOutSnapshot = (): PreferencesSnapshot => SIGNED_OUT;

/** The snapshot of the signed-in admin's store, or the inert signed-out one. */
export function usePreferencesSnapshot(): {
  store: AdminPreferencesStore | null;
  snapshot: PreferencesSnapshot;
} {
  const store = useAdminPreferencesStore();
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noSubscription,
    store?.getSnapshot ?? signedOutSnapshot,
    store?.getSnapshot ?? signedOutSnapshot,
  );
  return { store, snapshot };
}

/**
 * The three sidebar preferences; page sizes go through `usePageSizePreference`,
 * list-or-board choices through `useListViewModePreference`, layouts through
 * `useListLayoutPreference`, the page builder's
 * settings panel through `usePageBuilderSettingsPanelPreference`.
 */
export type SidebarPreferenceKey = 'sidebarPins' | 'sidebarCollapsedGroups' | 'sidebarRailMode';

/**
 * Feature 164 — one of the signed-in admin's sidebar preferences, and its setter.
 *
 * The setter applies the value at once and saves it in the background (FR-017):
 * the server is told the newest value, in order, however fast it changes; a
 * failed save keeps the value on screen and raises the notice
 * `useAdminPreferencesStatus` reports. Throws outside an `AuthProvider`; while
 * nobody is signed in it reads the defaults and the setter does nothing.
 */
export function useAdminPreference<K extends SidebarPreferenceKey>(
  key: K,
): readonly [AdminPreferences[K], (next: AdminPreferences[K]) => void] {
  const { store, snapshot } = usePreferencesSnapshot();
  const set = useCallback((next: AdminPreferences[K]) => store?.set(key, next), [store, key]);
  return [snapshot.values[key], set] as const;
}

/**
 * `specs/165-task-management/` R-14 — whether one list shows its records as a
 * list or a board, remembered for the signed-in admin across devices, and its
 * setter.
 *
 * `listId` names the list (`'tasks'`, `'tasks-mine'`); two screens naming the
 * same id share one choice. A list without a stored choice — or with one this
 * release does not understand (FR-015) — reads as `fallback`. Unlike a page
 * size, the choice is read **live**: a foreground refetch that brings another
 * device's choice switches the view, since it changes no list on screen
 * mid-read. The setter applies at once and saves that one list in the
 * background; while nobody is signed in it does nothing.
 */
export function useListViewModePreference(
  listId: string,
  fallback: AdminListViewMode = 'list',
): readonly [AdminListViewMode, (next: AdminListViewMode) => void] {
  const { store, snapshot } = usePreferencesSnapshot();
  const stored = snapshot.values.listViewModes[listId];
  const mode = (ADMIN_LIST_VIEW_MODES as readonly unknown[]).includes(stored)
    ? (stored as AdminListViewMode)
    : fallback;
  const set = useCallback((next: AdminListViewMode) => store?.setListViewMode(listId, next), [store, listId]);
  return [mode, set] as const;
}

const isLayout = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.length > 0 && value.every((id) => typeof id === 'string');

/**
 * `specs/227-list-layouts/` R1 — one list's own layout for the signed-in admin,
 * remembered across devices: its shown column ids, in order, or `null` when
 * there is none (nothing stored, a value this release cannot read, or nobody
 * signed in). While preferences are unavailable it answers `null` until the
 * admin changes the layout, then the layout chosen in this session; once
 * loading succeeds a layout already stored for the list replaces that choice
 * (the store's header says why). Read synchronously from the store, so a
 * list draws its layout in its first render (227 FR-011). Ids are returned as
 * stored, unknown ones included: which of them a list can draw is the list's
 * business, and keeping them is what lets a column come back (227 FR-005).
 *
 * The setter applies at once and saves that one list in the background; `null`
 * forgets it. A failed save keeps it for the session and raises the notice
 * `useAdminPreferencesStatus` reports. While nobody is signed in it does nothing.
 */
export function useListLayoutPreference(
  listId: string,
): readonly [readonly string[] | null, (next: readonly string[] | null) => void] {
  const { store, snapshot } = usePreferencesSnapshot();
  const stored: unknown = snapshot.values.listLayouts[listId];
  const layout = isLayout(stored) ? stored : null;
  const set = useCallback(
    (next: readonly string[] | null) => store?.setListLayout(listId, next),
    [store, listId],
  );
  return [layout, set] as const;
}

/**
 * Issue #482 — the signed-in admin's choice about the settings panel beside the
 * page builder, per width class, remembered across devices.
 *
 * `read` answers what is stored **now** — `null` for no choice, or one this
 * release does not understand (FR-015) — and nothing here re-renders the caller
 * when it changes: like a page size, the choice is read when an editor opens, so
 * neither a late load nor another device's choice moves a panel somebody is
 * working beside. `save` applies at once to what the next editor reads and is
 * sent in the background; a failed save keeps it for the session and is retried.
 * While nobody is signed in, and outside an `AuthProvider`, `read` answers
 * `null` and `save` does nothing: the page builder's shell is published, and a
 * host or a test may mount an editor with no session above it.
 */
export function usePageBuilderSettingsPanelPreference(): {
  read(widthClass: AdminPanelWidthClass): AdminPanelState | null;
  save(widthClass: AdminPanelWidthClass, state: AdminPanelState): void;
} {
  const store = useOptionalAdminPreferencesStore();
  return useMemo(
    () => ({
      read: (widthClass) => {
        const stored = store?.get('pageBuilderSettingsPanel')?.[widthClass];
        return (ADMIN_PANEL_STATES as readonly unknown[]).includes(stored) ? (stored as AdminPanelState) : null;
      },
      save: (widthClass, state) => store?.setPageBuilderSettingsPanel(widthClass, state),
    }),
    [store],
  );
}

export interface AdminPreferencesStatus {
  /** `unavailable` — nothing loaded; defaults are shown and nothing is saved (FR-018). */
  availability: Availability;
  /** A save failed and has not succeeded since: render the notice once (FR-017). */
  unsavedNotice: boolean;
  dismissNotice(): void;
}

const noop = (): void => undefined;

/** Whether preferences are loaded, and whether a failed save should be announced. */
export function useAdminPreferencesStatus(): AdminPreferencesStatus {
  const { store, snapshot } = usePreferencesSnapshot();
  return {
    availability: snapshot.availability,
    unsavedNotice: snapshot.unsavedNotice,
    dismissNotice: store?.dismissNotice ?? noop,
  };
}
