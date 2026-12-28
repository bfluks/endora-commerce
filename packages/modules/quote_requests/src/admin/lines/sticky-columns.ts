/**
 * `specs/208-quote-line-editing/` (contracts/admin-ui.md §2a; Q-16, U1) — the classes of a quote
 * line table that scrolls sideways inside `LineTableScroll`, shared by the read view, *Modify* and
 * the create screen so the three tables behave alike.
 *
 * - The identity column is sticky on the left at every width; the line total is sticky on the right
 *   from `md` only: below it a sticky pair would leave a phone about 24 px for the figures between.
 * - The edge shadow sits at the **inner** edge of a sticky cell, where content slides under it, and
 *   shows only while content is off-screen on that side (`data-overflow-start` / `-end` on the
 *   scroll container, the `lines-scroll` group).
 * - A sticky cell is opaque (its background clipped to its padding box, so the collapsed row divider
 *   runs through): the card's background token, and on row hover the opaque mix of the
 *   row's hover colour (`bg-muted/50`) over the card, so nothing scrolled beneath shows through.
 *   Both are semantic tokens, so a theme that redefines them (a dark one) follows.
 * - A spanning row (group heading, separator, section summary) keeps its content in view while the
 *   table scrolls: {@link STICKY_SPAN_CONTENT} wraps it. A totals label sticks beside the sticky
 *   total through {@link STICKY_END_LABEL}, so a label never sits off-screen beside its amount.
 *
 * Every string is written out whole: Tailwind finds classes by scanning the source.
 */

/** The scroll container's group name and the custom properties it measures. */
export const LINE_TABLE_SCROLL_GROUP = 'group/lines-scroll';

const OPAQUE_ROW_HOVER = '[tr:hover>&]:bg-[color-mix(in_oklab,var(--color-muted)_50%,var(--color-card))]';

/**
 * `specs/208-quote-line-editing/` (sixth review round) — a sticky cell's background, at rest and on
 * hover, stops at its padding box. The table is `border-collapse`: each cell's box holds its half
 * of the collapsed row divider, and an engine that paints a positioned cell above the table's
 * collapsed borders let the opaque background cover the 1 px divider under every sticky cell.
 * Clipped, the divider runs through at every width and while the table scrolls sideways; an engine
 * that already paints the border on top draws the same single line.
 */
const OPAQUE = 'bg-card bg-clip-padding';

/**
 * `specs/208-quote-line-editing/` (fourth review round) — while a combobox inside a sticky cell has
 * its list open (the *Modify* product field), the cell rises above the other sticky cells (`z-10`),
 * whose stacking would otherwise paint the next line's identity cell over the list. At 31 it is
 * above the save bar (30), as every other list of the page is, and under the app's top bar (35).
 * Only while the list is open: a closed cell keeps the stacking of every other row.
 */
const RAISED_WHILE_LIST_OPEN = 'has-[[role=combobox][aria-expanded=true]]:z-[31]';

/**
 * The identity column's cells, header included: sticky left at every width, shadow on its right,
 * raised while a list opened from it is open ({@link RAISED_WHILE_LIST_OPEN}).
 */
export const STICKY_START_CELL =
  `sticky left-0 z-10 ${RAISED_WHILE_LIST_OPEN} ${OPAQUE} ${OPAQUE_ROW_HOVER} ` +
  'after:pointer-events-none after:absolute after:inset-y-0 after:left-full after:w-3 after:bg-linear-to-r after:from-foreground/10 after:to-transparent after:opacity-0 after:transition-opacity group-data-[overflow-start]/lines-scroll:after:opacity-100';

/** The line total's cells, header and totals included: sticky right from `md`, shadow on its left. */
export const STICKY_END_CELL =
  `${OPAQUE} md:sticky md:right-0 md:z-10 ${OPAQUE_ROW_HOVER} ` +
  'after:pointer-events-none after:absolute after:inset-y-0 after:right-full after:w-3 after:bg-linear-to-l after:from-foreground/10 after:to-transparent after:opacity-0 after:transition-opacity md:group-data-[overflow-end]/lines-scroll:after:opacity-100';

/**
 * `specs/208-quote-line-editing/` (contracts/admin-ui.md §2a) — the editors' last two columns, both
 * sticky right from `md`: the row actions at the edge ({@link STICKY_ACTIONS_CELL}, its header marked
 * `data-sticky-actions`, measured as `--lines-actions-width`), and the line total just left of them
 * ({@link STICKY_END_BEFORE_ACTIONS_CELL}, with the edge shadow).
 */
export const STICKY_ACTIONS_CELL = `${OPAQUE} md:sticky md:right-0 md:z-10 ${OPAQUE_ROW_HOVER}`;

export const STICKY_END_BEFORE_ACTIONS_CELL =
  `${OPAQUE} md:sticky md:right-[var(--lines-actions-width,0px)] md:z-10 ${OPAQUE_ROW_HOVER} ` +
  'after:pointer-events-none after:absolute after:inset-y-0 after:right-full after:w-3 after:bg-linear-to-l after:from-foreground/10 after:to-transparent after:opacity-0 after:transition-opacity md:group-data-[overflow-end]/lines-scroll:after:opacity-100';

/**
 * The detail row of an editor line (its description): stays at the left edge while the table
 * scrolls sideways, as wide as the visible part of the table.
 */
export const STICKY_DETAIL_CONTENT = 'sticky left-2 w-[calc(var(--lines-viewport,100%)-1rem)]';

/**
 * The label of a totals row, inside a cell spanning every column but the total: stays just left of
 * the sticky total (its measured width, `--lines-end-width`) from `md`.
 */
export const STICKY_END_LABEL = 'inline-block md:sticky md:right-[calc(var(--lines-end-width,0px)+0.5rem)]';

/**
 * `specs/208-quote-line-editing/` (WCAG 2.4.11) — on the region holding an editor's lines and adds:
 * whatever takes the focus there (a field, a handle, a separator's title, a link, a description, a
 * button) is scrolled clear of the app's sticky top bar (56 px) and of the save bar fixed to the
 * bottom below 1024 px (taller on a phone, where its note wraps) or sticky from 1024 px.
 */
export const FOCUS_CLEARS_STICKY_BARS =
  '[&_:is(input,textarea,button,a,[tabindex])]:scroll-mt-20 [&_:is(input,textarea,button,a,[tabindex])]:scroll-mb-48 lg:[&_:is(input,textarea,button,a,[tabindex])]:scroll-mb-28';

/** The content of a spanning row: stays at the left edge, at most the visible width. */
export const STICKY_SPAN_CONTENT = 'sticky left-2 w-fit max-w-[calc(var(--lines-viewport,100%)-1rem)]';

/**
 * `specs/208-quote-line-editing/` (sixth review round) — the content of a spanning **editor** row on
 * both editors (group heading, separator, section summary and adds): kept at the left edge while the
 * table scrolls sideways, 40rem wide so a group name or a separator title has room, and never wider
 * than the visible part of the table (`--lines-viewport`, measured by `LineTableScroll`), so it stays
 * whole in view at 390 px. `STICKY_SPAN_CONTENT`'s `w-fit` left the create screen's fields at about
 * 236 px against *Modify*'s 488 px.
 */
export const STICKY_SPAN_EDIT_CONTENT = 'sticky left-2 w-[min(40rem,calc(var(--lines-viewport,100%)-1rem))]';

/**
 * `specs/208-quote-line-editing/` (contracts/admin-ui.md §2a) — a line's quantity and agreed-price
 * fields on both editors: no number spinners and a narrower inner padding, so a quantity of 99999
 * and a price of 1234567.89 are readable whole in the `w-20` / `w-28` fields.
 */
export const LINE_NUMBER_FIELD =
  'px-2 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
