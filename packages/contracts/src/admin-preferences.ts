import { z } from 'zod';
import { AdminNavDeclarationSchema } from './admin-contributions.js';

/**
 * Feature 164 — per-admin Admin UI preferences, held by `admin_users`
 * (`specs/164-admin-user-preferences/contracts/admin-preferences-api.md` §1).
 *
 * Strict on write: an unknown preference, a wrong shape, a duplicate or a value
 * beyond a bound is refused (FR-012). Tolerant on read: a value valid when it was
 * written may stop being understood later (a retired section or route, a removed
 * page-size option), so the read shape accepts any string list / boolean /
 * integer map and the Admin UI ignores what it does not understand (FR-015).
 *
 * Browser-safe: no `Buffer`, no Node API — the Admin UI imports this file.
 */

/** The closed set of preferences (FR-012). Adding one is a contract change. */
export const ADMIN_PREFERENCE_KEYS = [
  'sidebarPins',
  'sidebarCollapsedGroups',
  'sidebarRailMode',
  'listPageSizes',
  // `specs/165-task-management/` R-14 — list or board, per list (FR-018).
  'listViewModes',
  // Issue #482 — the settings panel beside the page builder, per width class.
  'pageBuilderSettingsPanel',
  // `specs/227-list-layouts/` R1 — which columns a list shows, in which order, per list.
  'listLayouts',
] as const;
export const adminPreferenceKeySchema = z.enum(ADMIN_PREFERENCE_KEYS);
export type AdminPreferenceKey = z.infer<typeof adminPreferenceKeySchema>;

/**
 * Technical bounds — abuse protection, not product limits (FR-008, owner ruling
 * (c)). The Admin UI never refuses a pin and never shows a count.
 */
/** 2.5 × the 80 sidebar entries the platform can contribute today. */
export const ADMIN_SIDEBAR_PINS_MAX = 200;
/** 13 sidebar sections plus `pinned`, with room. */
export const ADMIN_SIDEBAR_COLLAPSED_GROUPS_MAX = 32;
/** Lists that remember a page size; eight today. */
export const ADMIN_LIST_PAGE_SIZES_MAX = 128;
/** Lists that remember a list/board choice; two today (`tasks`, `tasks-mine`). */
export const ADMIN_LIST_VIEW_MODES_MAX = 128;
/** Lists that remember a layout (`specs/227-list-layouts/` R1); four planned. */
export const ADMIN_LIST_LAYOUTS_MAX = 128;
/** Column ids in one layout. */
export const ADMIN_LIST_LAYOUT_COLUMNS_MAX = 100;
/**
 * Characters in one column id. A custom-field column is `cf.<key>` and a key
 * may have 64 characters, so 67 must pass; 80 leaves room.
 */
export const ADMIN_LIST_LAYOUT_COLUMN_ID_MAX = 80;
/** The whole stored `listLayouts` map, in bytes of its JSON, judged after the merge. */
export const ADMIN_LIST_LAYOUTS_BYTES_MAX = 32 * 1024;

/**
 * How a list that offers both shows its records (`specs/165-task-management/`
 * R-14). A list absent from the map shows its default.
 */
export const ADMIN_LIST_VIEW_MODES = ['list', 'board'] as const;
export const adminListViewModeSchema = z.enum(ADMIN_LIST_VIEW_MODES);
export type AdminListViewMode = z.infer<typeof adminListViewModeSchema>;

/**
 * The two width classes the page builder's settings panel is remembered for
 * (issue #482): `wide` where the panel is a column beside the canvas, `narrow`
 * where it is laid over it. The Admin UI decides which one a screen is; a
 * choice made on one says nothing about the other. A class absent from the map
 * shows its default.
 */
export const ADMIN_PANEL_WIDTH_CLASSES = ['wide', 'narrow'] as const;
export const adminPanelWidthClassSchema = z.enum(ADMIN_PANEL_WIDTH_CLASSES);
export type AdminPanelWidthClass = z.infer<typeof adminPanelWidthClassSchema>;
export const ADMIN_PANEL_STATES = ['open', 'closed'] as const;
export const adminPanelStateSchema = z.enum(ADMIN_PANEL_STATES);
export type AdminPanelState = z.infer<typeof adminPanelStateSchema>;

/**
 * The page sizes a list offers. Declared here rather than in the Admin UI kit so
 * the server validates against the same array; the kit re-exports it as
 * `PAGE_SIZE_OPTIONS`.
 */
export const ADMIN_LIST_PAGE_SIZE_OPTIONS = [5, 10, 20, 50, 100, 500] as const;
export type AdminListPageSize = (typeof ADMIN_LIST_PAGE_SIZE_OPTIONS)[number];
export const ADMIN_LIST_PAGE_SIZE_DEFAULT: AdminListPageSize = 20;

/**
 * The collapse key of the sidebar's Pinned section. Deliberately **not** in
 * `AdminNavSectionNameSchema`: a module may not contribute an entry into it.
 */
export const ADMIN_PINNED_GROUP_KEY = 'pinned';

/** A sidebar destination — the rule a nav entry's `to` obeys, by reference. */
export const adminSidebarDestinationSchema = AdminNavDeclarationSchema.shape.to;
/** A sidebar group's collapse key: a section name or `pinned`. */
export const adminSidebarGroupKeySchema = z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/);
/** The id a list remembers its page size or view mode under (`orders`, `catalog-products`, `tasks-mine`). */
export const adminListIdSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
/** One of {@link ADMIN_LIST_PAGE_SIZE_OPTIONS}. */
export const adminListPageSizeSchema = z.literal(ADMIN_LIST_PAGE_SIZE_OPTIONS);

const unique = (xs: readonly string[]): boolean => new Set(xs).size === xs.length;

/**
 * One column id of a layout (`specs/227-list-layouts/` R1). Opaque to the
 * server: it judges the shape only, never whether a list has the column.
 */
export const adminListLayoutColumnIdSchema = z
  .string()
  .min(1)
  .max(ADMIN_LIST_LAYOUT_COLUMN_ID_MAX)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);

/** One list's layout: its shown columns, in order. Order is the meaning. */
export const adminListLayoutSchema = z
  .array(adminListLayoutColumnIdSchema)
  .min(1)
  .max(ADMIN_LIST_LAYOUT_COLUMNS_MAX)
  .refine(unique, { message: 'A column may be listed once.' });

// ---- write side: strict ---------------------------------------------------------

export const adminSidebarPinsSchema = z
  .array(adminSidebarDestinationSchema)
  .max(ADMIN_SIDEBAR_PINS_MAX)
  .refine(unique, { message: 'A destination may be pinned once.' });

export const adminSidebarCollapsedGroupsSchema = z
  .array(adminSidebarGroupKeySchema)
  .max(ADMIN_SIDEBAR_COLLAPSED_GROUPS_MAX)
  .refine(unique, { message: 'A group may be listed once.' });

const withinListBound = (record: Record<string, unknown>): boolean =>
  Object.keys(record).length <= ADMIN_LIST_PAGE_SIZES_MAX;
const withinViewModeBound = (record: Record<string, unknown>): boolean =>
  Object.keys(record).length <= ADMIN_LIST_VIEW_MODES_MAX;
const withinLayoutListBound = (record: Record<string, unknown>): boolean =>
  Object.keys(record).length <= ADMIN_LIST_LAYOUTS_MAX;

/** `PATCH /api/v1/admin/me/preferences`. `.strict()` refuses an unknown preference. */
export const adminPreferencesPatchSchema = z
  .object({
    sidebarPins: adminSidebarPinsSchema.optional(),
    sidebarCollapsedGroups: adminSidebarCollapsedGroupsSchema.optional(),
    sidebarRailMode: z.boolean().optional(),
    /** Per-list merge; `null` forgets the list (it returns to the default). */
    listPageSizes: z
      .record(adminListIdSchema, adminListPageSizeSchema.nullable())
      .refine(withinListBound, { message: `At most ${ADMIN_LIST_PAGE_SIZES_MAX} lists.` })
      .optional(),
    /** Per-list merge, as `listPageSizes`; `null` forgets the list (it returns to the default). */
    listViewModes: z
      .record(adminListIdSchema, adminListViewModeSchema.nullable())
      .refine(withinViewModeBound, { message: `At most ${ADMIN_LIST_VIEW_MODES_MAX} lists.` })
      .optional(),
    /** Per-class merge; `null` forgets the class (it returns to the default). */
    pageBuilderSettingsPanel: z
      .partialRecord(adminPanelWidthClassSchema, adminPanelStateSchema.nullable())
      .optional(),
    /**
     * Per-list merge, as `listPageSizes`; `null` forgets the list (it returns to
     * the built-in layout). The 32 KiB bound is judged by the server on the
     * merged map, which this request alone cannot know.
     */
    listLayouts: z
      .record(adminListIdSchema, adminListLayoutSchema.nullable())
      .refine(withinLayoutListBound, { message: `At most ${ADMIN_LIST_LAYOUTS_MAX} lists.` })
      .optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: 'Name at least one preference.' });
export type AdminPreferencesPatch = z.infer<typeof adminPreferencesPatchSchema>;

/**
 * `POST /api/v1/admin/me/preferences/legacy-import` — page sizes carried over once
 * from the browser (FR-022). Insert-if-absent per list: a stored value wins.
 */
export const adminPreferencesLegacyImportSchema = z
  .object({
    listPageSizes: z
      .record(adminListIdSchema, adminListPageSizeSchema)
      .refine(
        (record) => {
          const n = Object.keys(record).length;
          return n >= 1 && n <= ADMIN_LIST_PAGE_SIZES_MAX;
        },
        { message: `Between 1 and ${ADMIN_LIST_PAGE_SIZES_MAX} lists.` },
      ),
  })
  .strict();
export type AdminPreferencesLegacyImport = z.infer<typeof adminPreferencesLegacyImportSchema>;

// ---- read side: tolerant (FR-015) -----------------------------------------------

/**
 * A stored layout as it is read: a non-empty list of text ids, or `null` for
 * anything else, which the map then drops. Ids are not re-judged: one this
 * release does not know is the Admin UI's to ignore (227 FR-005).
 */
const storedListLayoutSchema = z.array(z.string()).min(1).nullable().catch(null);

/** What the server returns: every key present, defaults filled, inner tokens not re-judged. */
export const adminPreferencesSchema = z.object({
  sidebarPins: z.array(z.string()),
  sidebarCollapsedGroups: z.array(z.string()),
  sidebarRailMode: z.boolean(),
  listPageSizes: z.record(z.string(), z.number().int()),
  /**
   * Absent from a document stored before 165, or unreadable: read as `{}`
   * rather than failing the whole document. A mode the Admin UI does not know
   * is kept here and ignored there.
   */
  listViewModes: z.record(z.string(), z.string()).catch({}),
  /** Absent from a document stored before issue #482, or unreadable: read as `{}`, as `listViewModes`. */
  pageBuilderSettingsPanel: z.record(z.string(), z.string()).catch({}),
  /**
   * `specs/227-list-layouts/` R1. Absent or unreadable: `{}`. A malformed
   * entry is dropped and its neighbours kept, so one bad list never costs
   * another its layout.
   */
  listLayouts: z
    .record(z.string(), storedListLayoutSchema)
    .catch({})
    .transform((record) => {
      const kept: Record<string, string[]> = {};
      for (const [list, layout] of Object.entries(record)) if (layout !== null) kept[list] = layout;
      return kept;
    }),
});
export type AdminPreferences = z.infer<typeof adminPreferencesSchema>;

export const ADMIN_PREFERENCES_DEFAULTS: AdminPreferences = {
  sidebarPins: [],
  sidebarCollapsedGroups: [],
  sidebarRailMode: false,
  listPageSizes: {},
  listViewModes: {},
  pageBuilderSettingsPanel: {},
  listLayouts: {},
};

export const adminPreferencesResponseSchema = z.object({ data: adminPreferencesSchema });
