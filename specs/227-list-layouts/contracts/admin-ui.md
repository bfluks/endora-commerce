# Contract: admin UI

## 1. Kit: `packages/admin-kit/src/components/list-layout/` (slices 1a, 2a)

```ts
export interface LayoutColumn<T> extends ResponsiveColumn<T> {
  label: string;           // plain text for the dialog and announcements
  builtIn: boolean;        // in the built-in layout; array order is the built-in order
  identifying?: boolean;   // always shown, can be moved
}
export interface ListLayoutView { columns: readonly string[]; ordered: boolean }     // 2a

export function useListLayout<T>(options: {
  listId: string;
  columns: readonly LayoutColumn<T>[];     // only what a layout may hold, and only what this reader is offered
  view?: ListLayoutView | null;            // 2a: the applied saved view's columns
}): {
  columns: ResponsiveColumn<T>[];          // to draw, in order
  source: 'own' | 'built-in' | 'view';
  shown: readonly string[];                // what Save view stores
  change(ids: readonly string[]): void;
  restoreDefault(): void;
  preview(ids: readonly string[] | null): void;  // draws ids, stores nothing; bound to the stored layout of its first call
  previewing: boolean;                     // a preview is set and its stored layout has not changed since
  entries: readonly ListLayoutEntry[];     // for the button
};
export function ListLayoutButton(props: { layout: ReturnType<typeof useListLayout> }): ReactNode;
export function withContextualColumn<T>(columns, column, afterId: string): ResponsiveColumn<T>[];
```

| Case | Behaviour |
| --- | --- |
| Stored id not offered | Not drawn, not in the dialog, kept at the next change |
| Nothing stored is offered | The built-in layout |
| An identifying column missing from a stored layout | Drawn first |
| `view` with `ordered: false` | The view's columns in built-in order |
| Phone card | `hideOnMobile` counts for the built-in layout and for a view with `ordered: false`; otherwise every shown column is on the card |
| Change while `view` is set | In memory, until the view is cleared or another is applied |
| *Restore default* while `view` is set | Not offered: the dialog says that a saved view decides the columns now |
| Row selection, row actions, contextual column | Never passed in. The screen composes `[select, ...layout.columns]` |

**Dialog.** Title *Columns*. Shown columns first, in order; a separate group for the others. Each row: a checkbox with the label, a drag handle, up and
down buttons. An identifying column has its checkbox ticked and disabled, with *Always shown* as its description. A change applies behind the
dialog at once; there is no save button. Hiding a column keeps focus on its checkbox in the other group. One polite live region says every show,
hide, move, cancel and restore, a sentence equal to the last one included. Targets are at least 44 px on a phone; no sideways scroll at 360 px.

**Keyboard grab.** A column held by the keyboard is a preview: its moves are drawn at once in the dialog and in the list
behind it, and nothing is stored. The drop stores the order once; a drop that leaves the order as it was picked up stores
nothing. Escape drops the preview and stores nothing. If the stored layout or the offered column ids change during the
grab (a load, a refetch, a column offered late), the preview is void: the stored layout is drawn and the grab ends as
cancelled, saying where the column really is — or, when the column is no longer shown, that it is hidden, with focus on
its checkbox, or on the shown group's tab stop if it left the dialog. A new array of the same column ids keeps it. Any
other action in the dialog — a checkbox, an arrow pair or a drag of any column, grabbing another column, *Restore
default*, closing it by any way — first ends the grab as a drop and then acts on that order. Focus stays on the control
that acted.

**States.** Preferences unavailable: works for the session with no notice, as every other preference does (the shared
store raises *could not be saved* only when a write fails, and nothing is written while preferences are unavailable).
Once they load, a layout already stored for the list wins and the session's change for that list is dropped; with none
stored the change is written; a restore is always written, and so is any later change of a list restored in the
session (research R1). No own layout: *Restore default* is
`aria-disabled` and ignores the press, so focus stays on it after a restore; an arrow at an edge behaves the same way.

## 2. Kit: `SavedViewsControl` (2a, 6)

- `onClear?(): void` (2a): the selected view was unselected, deleted, or found gone.
- `SavedViewState.columnsOrdered?: boolean` (6a): sent and read as given.
- Without either, behaviour and requests are what they are today.

## 3. Kit: cells

`AccountManagersCell` (5a): names separated by commas; an *inherited* note as text, not colour alone. Used by organizations and orders.
`CustomFieldCell` (7a): label of a choice, localized date and number, yes or no; long text cut, the whole opened by a focusable button.
`AmountRangeFilter` (2b): two amounts and the currency they are **given** by the screen. It draws no currency box: the order list puts one beside it, the quote list passes its existing filter. A range is sent only with a valid
code and when it is not reversed; the field says what is missing.
`SalespersonFilter` (5b): multiple choice over options and a value it is given; it knows no endpoint. Used by orders and quote requests.

## 4. Columns per list

*Built-in* columns keep today's order. New ones are off until chosen.

| List | Identifying | Built-in | Offered | Structural, contextual |
| --- | --- | --- | --- | --- |
| Organizations (`organizations`) | name | name, status, VAT, registered | address, city, tax ID (1b), account managers (5a), head office/branch (8), `cf.*` (7a) | *Waiting because* after status |
| Orders (`orders`) | order | as `DEFAULT_VISIBLE` today | the others of today; external reference (2a), net amount (2b), source quote (3), salesperson (5b), `cf.*` (7b) | row selection, row menu |
| Quote requests (`quote-requests`) | number | as `DEFAULT_VISIBLE` when slice 9 starts | the others; created, salesperson (9a), `cf.*` (9c) | — |
| Projects (`projects-list`) | number, title | the columns when slice 11 starts | `cf.*` (11b) | — |

- On the phone card, the tax ID stays under the organization's name as today, also when its column is shown. The desktop table never showed it there and still does not: `ResponsiveTable` draws `meta` on cards only.
- *Source quote* is offered when `quote_requests` is present and the reader holds `rfqs:read` or `rfqs:handle`. The number links to the quote.
- *Net amount* is headed *Goods net, before discount*.
- Labels exist in English and Polish. The Polish text is written for the salesperson, not translated word for word.

## 5. Filters

- *Salesperson* (5b, 9b): multiple choice over the options endpoint with *Nobody assigned* first. An id in a loaded view that is not an option
  shows as *unavailable*, still narrows, and can be removed. Options are read when the filter is first opened or a view names an id.
- *Product* (10): one box and *Add product*, up to three, each with its remove button.
- Saved views carry every new filter. Unknown keys are ignored, as today.
- Every new filter resets the page to 1 and counts in *Clear filters*.
