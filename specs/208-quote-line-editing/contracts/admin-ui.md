# Contract: admin and storefront UI

UX rules: `.claude/skills/ux-laws/SKILL.md`. The designer owns final copy and layout. This file
fixes structure, files and behaviour only.

## 1. New files (keep page edits to wiring)

```text
packages/modules/quote_requests/src/admin/lines/
  useLineCatalog.ts            # fetch GET :id/line-catalog, POST line-catalog for unsaved product keys; cache by key
  LineIdentityCell.tsx         # thumbnail (or placeholder) + name + variant + product code + product link (catalog:read)
  LineAttributeCells.tsx       # one <td> per configured column; empty cell when null
  LineDescriptionField.tsx     # textarea, 2000 counter, error slot (Modify + create)
  LineTexts.tsx                # read view: customer note (unchanged) + labelled description
  SeparatorRow.tsx             # read: full-width title row; edit: title input (1–120), handle, move menu, remove
  separators.ts                # pure: interleave for display, draft ops (insert/rename/move/remove), body mapping
  kind-summary.ts              # pure: per-kind value/quantity (R-13)
  KindSummary.tsx              # table under the totals; hidden when kind is null
  AccessorySuggestions.tsx     # non-modal panel after an add; per-accessory quantity + Add; dismiss
  useAccessorySuggestions.ts   # POST accessory-suggestions for the batch just added
```

Settings (Q-11, research R-6):

```text
packages/modules/settings/src/admin/components/SettingRowEditor.tsx   # referenceSource set → zone settings.setting.input; read-only fallback
packages/contracts/src/admin-contributions.ts                         # 'settings.setting.input' + SettingsSettingInputZoneProps
packages/modules/catalog/src/admin/zones/AttributeReferenceInput.tsx  # the catalogue attribute picker (contracts/catalog.md §4)
```

`SettingsSettingInputZoneProps`:

```ts
export interface SettingsSettingInputZoneProps {
  readonly settingCode: string;                 // matchable
  readonly ownerModule: string;                 // matchable
  readonly referenceSource: string;             // matchable, e.g. 'catalog.attribute'
  readonly referenceFilter: string | null;
  readonly multiple: boolean;                   // valueType === 'string_list'
  readonly value: string | readonly string[];   // string when !multiple ('' = none), string[] when multiple
  readonly onChange: (next: string | readonly string[]) => void; // the host saves; the contributor never does
  readonly readOnly: boolean;                   // no settings:write, or inherited channel view
  readonly describedById: string | undefined;   // the row's error/description id, for aria-describedby
}
```

- There is no `invalid` prop. A server refusal (`SETTING_VALUE_SHAPE_MISMATCH`, `VALIDATION_FAILED`)
  surfaces at the page's Save, as for every setting row.
- The picker owns no quote copy. The more-than-4-columns hint and the no-kind-attribute hint are part
  of the `quote_requests` setting descriptions (data-model §1.5), which the row already shows.
- Entries are trimmed keys. A whitespace-only or padded key is refused by the platform with
  `SETTING_VALUE_SHAPE_MISMATCH`.
- The host mounts `<AdminZone name="settings.setting.input">`. It first probes with `useAdminZone`
  (precedents `ProjectDetail.tsx` L90 and `ProductAttributesTab.tsx` L124), so no kit change is needed.
- When the probe is empty, the host shows the stored count with the single key `settingReference.count`
  ("Chosen: {count}" / "Wybrano: {count}"; `settingReference.none` when empty) and the reason "The list of attributes is not
  available to you". For the 208 settings, the probe is empty only when the admin lacks `catalog:read`:
  `quote_requests` depends on `catalog`, so the rows are gone while `catalog` is off. It offers no editable field and no Reset. Copy goes in
  `packages/modules/settings/i18n/{en,pl}.json` under `settingReference.*`.

## 2. Screens

| Screen | Changes |
| --- | --- |
| `RfqDetail.tsx` read view (L1118–1248) | The inline table body moves to `QuoteLinesReadTable` in `lines/`. Columns: identity (thumbnail, name, code, link), configured attribute columns, then today's columns. Separators interleaved as `SeparatorRow`. `LineTexts` under each line. The no-fixed-price marker stays on the line as today. `KindSummary` under the totals. |
| `RfqDetail.tsx` `ModifyCard` | `renderLine` uses `LineIdentityCell`, `LineAttributeCells` and `LineDescriptionField`. The `LineGroupsEditor` line list carries separators as lines of kind `separator` (see §3). Per section footer: *Add products* (dialog with `quantities`, `attributeFilters`, `alreadyAddedSelectable`, `showNoFixedPriceMarker`), *Add empty line* and *Add separator* — *Add products* and *Add separator* are named as on the create screen, which has no *Add empty line*: a create line always has a product, and its quick add above the table is the way to type one in. `KindSummary` follows the draft. Body adds `lineDescription` and `separators`. `AccessorySuggestions` after any add. |
| `RfqCreatePage.tsx` | Same `renderLine` pieces, description field, separators, dialog flags, quantities from the picker, suggestions, kind summary. One browser button per section, *Add products* (no second, differently named button above the table); the quick add stays above the table. |
| Product editor (catalog) | `accessory` link sub-table (contracts/catalog.md §1.2). |
| Generic Settings screen | Two rows from the manifest, each edited through `settings.setting.input` → `AttributeReferenceInput` (Q-11). An entry that has become unavailable stays listed and marked until it is removed. |
| `RfqHistory.tsx` | Five new change sentences. |

## 2a. Admin line table layout (Q-16, U1, U2)

- `QuoteLinesReadTable` and the *Modify* editor take `columnCount = base + attributeColumns.length` and
  pass it to every spanning row: group heading, separator, section totals and grand total. The read
  view's hard-coded `colSpan` values (RfqDetail L1134, L1197, L1220, L1228, L1238) go away.
- The identity column is sticky on the left at every width. The line total is sticky on the right from
  `md` only: below `md` a sticky pair left a 390 px phone about 24 px for quantity and prices, so the
  total scrolls with the figures and the identity cell narrows (`w-36`, 32 px thumbnail), leaving about
  160 px. The classes live in `QR/src/admin/lines/sticky-columns.ts`, shared by the read view, *Modify*
  and the create screen.
- Sticky cells are opaque on the card's background token (`bg-card`), and on row hover take the opaque
  mix of the row's hover colour over the card, so nothing scrolled beneath shows through. Both
  backgrounds stop at the cell's padding box (`bg-clip-padding`, sixth review round): the table is
  `border-collapse`, and a browser that paints a positioned cell over the collapsed borders would
  otherwise hide the 1 px row dividers under every sticky cell.
- Each attribute column has `min-w-[8rem]`. The table sits in an `overflow-x-auto` container
  (`LineTableScroll`). The scroll affordance is an edge shadow at the **inner** edge of each sticky
  column, where content slides under it, shown while content is off-screen on that side; below `md` the
  right edge, which has no sticky column, shows its own shadow.
- While the table overflows, the container is a focusable region (`tabIndex 0`, `role="region"`,
  translated name `quoteLines.table.scrollRegion`, focus ring), so a keyboard can scroll it (WCAG 2.1.1).
- Semantics: a visually hidden caption (`quoteLines.table.caption`); the product cell is the row header
  (`<th scope="row">`); a group heading and a separator are heading cells with `scope="rowgroup"`; each
  totals label is `<th scope="row">`.
- Group headings, separators and section summaries keep their content in view while the table scrolls
  sideways (an inner wrapper sticky on the left, at most the visible width). On both editors that
  wrapper is `STICKY_SPAN_EDIT_CONTENT`: 40rem, never wider than the visible part of the table, so a
  group name or separator title is 488 px wide from 768 px on either screen and stays whole in view at
  390 px (sixth review round; the create screen's `w-fit` left it about 236 px). From `md`, each totals label
  sticks just left of the sticky amount, so net, VAT and gross labels are never off-screen beside their
  amounts, however many attribute columns there are.
- **Editor column order (review round, *Modify* and the create screen alike).** Product cell — drag
  handle with the line's menu (*Move up* / *Move down*, *Move to group*) under it, thumbnail, wrapping
  name, code, link, and on *Modify* the product field under them at the cell's full width — sticky
  left; then quantity (`w-20`) and agreed price (`w-28`); then reference/difference and proposed where
  the screen has them (*Modify*); then the attribute columns; then the line total and the row's actions
  (*Split line*, *Remove*), both sticky right from `md` (`STICKY_END_BEFORE_ACTIONS_CELL`,
  `STICKY_ACTIONS_CELL`; the actions header is marked `data-sticky-actions` and measured as
  `--lines-actions-width`). The *Overview* keeps its column order.
- **The description row.** Each line's *Description for the customer* is a row of its own directly
  below the line (`LineGroupsEditor`'s `renderLineDetail`), one cell spanning every column, its
  content sticky left and as wide as the visible part of the table (`STICKY_DETAIL_CONTENT`), with
  label, counter and error; it moves, drags and is removed with its line, and the field's accessible
  name carries the line's name.
- **Product names.** The identity cell wraps with `overflow-wrap: anywhere` and caps its content at
  24rem, so a long unbroken word never widens the product column. Below `md` the handle and thumbnail
  sit above the name, which gets the cell's whole width.
- **Focus under sticky cells.** `LineTableScroll` scrolls a focused field clear of the sticky product
  cell (and from `md` of the sticky total and actions); a field inside a sticky cell or a sticky
  spanning row is never moved.
- **Totals below `md` (*Overview*).** Each totals label and its amount stay together at the left edge;
  from `md` the label sticks beside the sticky amount as before.
- **Detail sidebar.** On *Modify* the sidebar sits beside the tabs from `2xl` (1536 px) only; below
  it stacks under them, so from 1100 to 1440 px the *Modify* table keeps a line's product, quantity
  and agreed price in view (second review round: beside the tabs from `xl` it covered the price at
  1280 and 1366 px). On *Overview* and *History* it sits beside them from `xl` (1280 px), as before
  208 (third review round). One grid element serves every tab, so a tab change only changes its
  classes: the sidebar is not remounted and the focus stays on the tab.
- **Figures.** Quantity (`w-20`) and agreed price (`w-28`) on both editors have no number spinners
  and a `px-2` padding (`LINE_NUMBER_FIELD`), so a quantity of 99999 and a price of 1234567.89 are
  readable whole. The create screen's product cell is at least 16rem from `md`, as on *Modify*.
- **Product field (*Modify*).** The picker asks for `wideList`: its open list is at least 24rem wide,
  at most the viewport less 5rem (so at 390 px it stays inside the line table's scroller; fifth review
  round), and each name wraps to two lines. While its list is open the sticky
  product cell holding it rises from `z-10` to 31 (only while a combobox in it is expanded), so the
  next lines' sticky cells, separators, group headings and description rows do not cover the list; like
  the page's other lists it is above the save bar (30), and it stays under the app's top bar (35)
  (fourth review round). The create screen's
  quick add asks for `wideList` too.
- **Focus and the pointer.** `LineTableScroll` reveals a focused field (sideways and vertically) only
  for keyboard and programmatic focus; while a pointer is pressed (from `pointerdown` in the table
  to `pointerup` / `pointercancel` anywhere) focus is not followed by any scroll, so a click near the
  window's edge is not moved away from the pointer before it lands.
- **Focus under the sticky bars.** On both editors the region holding the lines and their adds sets a
  `scroll-margin` on everything focusable in it (`FOCUS_CLEARS_STICKY_BARS`: 80 px top for the 56 px
  app bar, 192 px bottom for the save bar fixed below 1024 px, 112 px from 1024 px), and
  `LineTableScroll` scrolls the page by that margin when the browser does not (a field inside a sticky
  wrapper, e.g. the description).
- **A keystroke redraws its own row (merge of master `084158cbaa`, issues #3700 and #943).** On
  *Modify* a keystroke in a line's quantity, agreed price or description, or in a separator's title,
  redraws that row's own parts alone; one in the header note or the validity days (`ModifyTerms`,
  its own state) redraws no row. A line's product field, marks, cells and description row are
  memoised components (`ModifyLineProduct`, `ModifyLineMarks`, `ModifyLineCells`,
  `ModifyLineDescription`), a separator's title field and *Remove* are memoised inside
  `SeparatorRow`, the row callbacks keep their identity, the draft is compared with its baseline by
  identity, and the agreed-price prefill applies one update per chunk of up to 200 lines. The
  editor's line rows are memoised (`LineGroupsEditor`, table layout): with `renderLine` and
  `renderLineDetail` keeping their identity, a keystroke draws that line's cells, handle and menu
  alone; section summaries, totals and the kind summary follow every keystroke. The product
  pickers take the names the screen holds (`knownLabels`: the quote's lines and every product
  picked on the form), so no line asks the catalogue for its name.
  `LineTableScroll` measures once laid out, on scroll and on a size change of the container or the
  table — never after every render — and writes `--lines-end-width` on the table's footer, which
  alone reads it, so a typed figure that widens the total restyles no row. The create screen draws
  one row per keystroke too: its row handlers keep their identity and a line's price question state
  travels on the line handed to the editor, so the price asked and answered after a quantity draws
  that line alone. Tests: `RfqDetail.modify-rerender` (with descriptions, separator titles and a line
  in a group that holds a separator; each line's handle and menu counted), `RfqCreatePage.rerender`,
  `kit-line-groups-memo-rows`. Production build at 1,000 lines (tasks.md, keystroke note), median
  ms per key, master / after: *Modify* quantity 241 / 374, price 264 / 368, description – / 405,
  separator title – / 325; create quantity 284 / 313, price 272 / 323. About 140 ms of each frame is
  the compositor re-layerizing some 4,100 sticky-cell layers, whatever changed; see the options
  there.
- **A line that needs its variant (issue #3558).** *Overview*'s read table marks such a line
  (*No variant*) and, for a role that may handle the quote, offers *Set variant* on the line
  (`LineVariantDialog`); `rfqs:read` alone sees the mark only. Once set, *Modify* starts again from
  the re-read quote, so the line's name, variant and line catalogue entry follow. Under the totals
  the read table says whose VAT they are (issue #3309: the payer's, or that it may change with the
  billing address). `DetailSidebarLayout` lives in `components/` and is one wrapper with and without
  a sidebar, on every tab.
- **Measured** (Chromium, real admin app, fake API; 0 and 4 attribute columns, English and Polish; second
  review round: also 1280 and 1366 px, with and without groups, with and without sidebar content): at
  every width from 1100 to 1440 px product, quantity and agreed price fully visible on *Modify* and the
  create screen;
  at 390 px no page-level horizontal scroll, a focused quantity clear of the sticky product cell, the
  description 306 px wide, and every *Overview* totals label and amount visible. Numbers in tasks.md
  (T070/T073 status).
- Price columns are not merged in this spec.
- There is no column cap (Q-16). The columns setting's description says the table scrolls horizontally
  beyond 4 columns.
- A separator in a group with no product line shows the cue "Hidden from the customer: empty group".
- A hidden product's line, or a hidden variant's (Q-13), renders like a deleted product's: placeholder, no attribute values,
  no link, the stored name. It counts under *Unclassified* in the kind summary.

## 3. `LineGroupsEditor` and separators

The editor is domain-free and already takes caller-rendered lines. Separators join `lines` as
`{ key, groupKey, kind: 'separator' }` rows. The caller's `renderLine` returns one spanning cell for
them in table layout (`columnCount`). The editor needs one change, in
`AK/line-groups/LineGroupsEditor.tsx`: an optional `isSpanning?: (line) => boolean`, so it does not
wrap a spanning row's cells with the default cell padding. Drag, keyboard and *Move to group* work
unchanged (FR-022). `renderSummary` receives every line of the section, separators included;
`quote_requests`' summary filters them out.

**Without groups (review round, FR-020, FR-022).** The opt-in `reorderUngrouped` makes the bare list's
lines — product lines and separators alike — reorderable by the same handle, keyboard moves and
announcements, with no *Move to group* menu while there is no group. Off by default, so the order
screens render and behave as before; *Modify* and the create screen pass it. The save sends the new
order (`items` order and each separator's `lineIndex`), and an unchanged quote is not dirty.

**Single-pointer moves and the last place (second review round, WCAG 2.5.7).** The opt-in `stepMoves`
puts *Move up* / *Move down* in each line's menu, with and without groups, before the groups to move to;
a step is announced as the keyboard move, disabled at the list's ends, and focus stays on the menu
trigger (named "Move <line>"). With `reorderUngrouped` and no group, a drop zone after the last line
shows while a line is dragged, so a pointer can put a line last (a drop on a line lands before it).
With groups each section's summary and footer rows already take a drop at the section's end, so the
grouped list is unchanged. With `renderLineDetail` both rows of the dragged line are shaded. Both quote
editors pass `stepMoves`; the order screens pass none of these and are unchanged.

**Drop side and the line menu (third review round).** With `stepMoves` a pointer drop on a line
lands after it when the line is dragged downwards (in the order of every section) and before it when
dragged upwards (`useGroupedReorder`'s `directionalDrop`); the drop mark is drawn on that side, under
the line's description row when it has one. So a drop on the row directly below moves the line,
grouped or not. A pointer drop on a lower group's heading from a section above makes the line that
group's first line; a drop on a heading from below, on the rest of a section, or on the end drop zone
lands at the end, as before (fourth review round; `useGroupedReorder`'s `getSectionHeadingProps`).
With `lineMenuModal={false}` each line's menu is non-modal: it locks neither the
page's scroll nor the pointer outside it (a modal menu's scroll lock, with the theme's
`overflow-x: clip`, reset a scrolled page to the top), and keeps Escape, the arrow keys, the deferred
item actions and the return of focus to its trigger. Nothing covers the page while it is open: capture
listeners on the document, present only while the menu is open and until the press that closed it has
ended, take the first press outside it (mouse, touch or pen, the trigger included), which only closes
the menu and returns focus to the trigger, activating, focusing or dragging nothing under it; the next
press works normally, after a right or middle press too, and a wheel or touch scroll that starts
outside scrolls the page and its inner scroller (fourth review round; no layer since the fifth). Both
quote editors pass it; the order screens do not. With `stepMoves`, *Move to group* returns the focus to
the moved line's menu trigger, as a step does (fifth review round).

**Deleting a group** focuses the next group's name field, else the previous group's, else *Add
group*.

**A second row per line.** The opt-in `renderLineDetail` (table layout) renders a row under a line,
one unnamed cell spanning `columnCount`, sharing the line's drag and drop; a spanning line gets none.
The quote editors put the description there (§2a).

**Focus.** Adding a row by its button focuses its first field (a separator's title, an empty line's
product). Removing a row focuses the next row of its section, else the previous one, else the
section's *Add products*. A refused save — on the client or by a `400` — focuses and scrolls to the
first field in error. The suggestions panel's *Retry* keeps focus in the panel (its named region);
*Dismiss* returns it to the section's *Add products*.

**Names and refusals.** Quantity and agreed price are named by their column and the line's name (or
number) on both screens; the product field, *Remove* and *Split line* carry it too. A separator's
handle reads "Reorder separator “<title>”" and its menu "Move separator “<title>”" (Polish "Zmień
położenie separatora „…”", "Przenieś separator „…”"), through `LineGroupsEditor`'s
`getLineMoveLabels`; its row and its move announcements name it "Separator “<title>”" (sixth review
round). On the create screen a line carried from a base quote shows its variant beside the name and
the customer's note under *Customer's note:* (`LineTexts`), as *Overview* does, and every name that
carries the product (link, quantity, price, description, move, *Remove*) carries the variant too. *Modify* names its stored lines the same way. A refusal's `items.N.lineDescription` and `separators.N`
paths are mapped to rows and translated messages by one helper, `lines/line-refusals.ts`, used by both
pages; the server's own `issue` is never shown.

`separators.ts` maps the editor's flat list back to the body: product lines in order → `items`; each
separator → `{ id?, title, groupKey, lineIndex = number of product lines before it in its section }`.

`SplitLineDialog` is not offered on a separator row.

**Accessory suggestions (decision of 2026-12-22).** On the create screen and on *Modify* the suggestions
are narrowed only by the administrator's own product visibility (what `catalog:read` and their role's
visibility rules let them see), not by what the quote's organisation may buy — no organisation or
channel assortment filter — and they carry no label saying so: the same rule as an administrator's
quote creation (spec FR-019). A batch with no accessory shows nothing (US4 scenario 5): no panel, the
"no accessory" sentence for a screen reader only; loading, failure with *Retry*, and a non-empty list
show as before.

## 4. Storefront

- `storefront/lib/api/rfq.ts`: `RfqItem.lineDescription?: string | null`; `RfqDetail.separators?: RfqSeparator[]`.
- `storefront/components/line-groups/GroupedLineRows.tsx`: optional `separators` prop, interleaved by
  `interleaveSeparators` (from contracts) in both the grouped and the flat branch. A separator row is
  `<tr className="line-separator"><th colSpan={columnCount} scope="rowgroup">{title}</th></tr>`.
  Styling uses the **storefront** tokens of `storefront/app/globals.css` (`text-fg`, `border-line`,
  `text-muted`, `bg-surface-alt`); the admin names `text-foreground` / `border-border` do not exist there
  (U3).
  - Band: `bg-surface-alt text-fg font-semibold text-sm border-y border-line px-4 py-2 text-left
    break-words`.
  - It is visually weaker than the group heading, and a 120-character title wraps at 360 px.
  - `GroupedLineRows` has no mobile card variant: it is table rows only, inside the page's own scroll.
    So the separator row is the mobile rendering too, and T055 asserts that it wraps.
- `storefront/app/(account)/quote-requests/[id]/page.tsx` (L276): under the note, the description with
  label `account.quote.lineDescriptionLabel` (en/pl in `storefront/lib/i18n/messages/account.ts`);
  the note comes first. The label is "Seller's note:" / "Opis od sprzedawcy:", an owner decision. The PDF
  keeps "Description" / "Opis".
- Hiding a separator whose group has no product line is owned by the contracts helper
  `interleaveSeparators(sections, separators, { omitEmptyGroups: true })`. The storefront and the PDF call
  it, and neither re-implements the rule.
- `storefront/components/rfq/RfqDraftView.tsx` is unchanged. It is the browser-held basket of an unsent
  request and has no server lines, so there is nothing to show. Its submit body carries neither field
  (pinned by T057).
- A separator in a group that holds no product line is hidden together with that group on the offer
  (FR-023 as amended). The Admin UI still shows it.
- No raw colour class on the offer's separator row or description label.

## 5. Copy (en / pl), module bundle `QR/i18n/*.json` unless noted

Keys under `quoteLines.*`: `description.label`, `description.placeholder`, `description.tooLong`,
`description.customerNoteLabel`, `separator.add`, `separator.titleLabel`, `separator.titleRequired`,
`separator.remove`, `separator.ariaRow`, `identity.productCode`, `identity.openProduct`,
`identity.noImage`, `kindSummary.title`, `kindSummary.unclassified`, `kindSummary.value`,
`kindSummary.quantity`, `kindSummary.pricedLinesTotal`, `accessories.title`, `accessories.suggestedBy`, `accessories.alreadyOnQuote`,
`accessories.add`, `accessories.dismiss`, `picker.addProducts`; history
`rfq.detail.history.change.{line_description,separator_added,separator_removed,separator_renamed,separator_group}`;
`settingLabels.quote_requests.line_attribute_columns.{name,description}`,
`settingLabels.quote_requests.kind_attribute.{name,description}`.

Kit strings (`core` bundle, `packages/modules/_i18n/i18n/{en,pl}.json`, published as
`@endora-commerce/mod-i18n`):
- `productBrowser.quantity`, `productBrowser.quantityInvalid`, `productBrowser.selectionView`,
  `productBrowser.alreadyAddedMarker`;
- `productBrowser.filters.{title,productGroup,variantGroup,yes,no,valuePlaceholder,clearAll,remove,noMatches}`.

Settings strings: `packages/modules/settings/i18n/{en,pl}.json` `settingReference.{count,none,unavailableReason,allChannelsOnly}`.
Catalogue picker strings: `CAT/i18n/{en,pl}.json` `settingsAttributeInput.{search,add,remove,moveUp,moveDown,clear,unavailable,noResults}`.

Every key listed in this section is created in **both** `en` and `pl` by the task that first uses it
(tasks name them).
