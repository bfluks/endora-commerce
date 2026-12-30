# Quickstart: checking the feature by hand

For a reviewer with a running development stack (`pnpm run setup`, `pnpm run dev`) and demo data. Each section names its slice.

**People.** *Admin*: every permission. *Rep*: role `sales_representative`, assigned to one organization, with `rfqs:read` and without
`rfqs:see_all`. *Clerk*: `orders:read` and `customers:read` only.

## 1. Layout (1, repeat on each list in 2, 9, 11)

1. *Admin* opens Organizations. The columns are name, status, VAT, registered.
2. *Columns*: show City, move it up twice with the buttons, hide VAT. The table behind changes at once.
3. Sign in with another browser: the same layout, from the first paint.
4. Do step 2 with the keyboard only, then at 360 px by touch. A screen reader says each move.
5. *Restore default*: step 1 again. Name cannot be unticked. Row selection and row actions are not in the dialog.
6. Open the pending-verification queue: the same layout, plus *Waiting because* after status.
7. Block `PATCH …/me/preferences` in the browser and change a column: the change stays, and the notice says it was not saved.

## 2. Views over a layout (2a, 6)

1. Change the order list's layout. Apply an older view with columns: its columns, in the built-in order.
2. Clear the view, or delete it: the own layout is back.
3. Save a view in a new order; open it in another browser: that order.
4. On Products, saved views work as before.

## 3. Net amount and references (2)

Range 100 to 200 without a currency: the field asks for one and nothing is sent. With `PLN`: only such orders; total, counts and CSV rows agree. An order with two references
shows both.

## 4. Hidden quote (3)

1. Set the quote visibility to *own*. Place two like orders for *Rep*'s organization reach: one from a quote *Rep* may not see, one from none.
2. *Rep* searches the quote's whole number and then one digit of it. Compare with a number that does not exist: same rows, total, counts, CSV.
3. The source quote cell is empty for both orders. *Admin* sees and opens the quote.
4. *Clerk* is not offered the column, and the search does not find the number.
5. Switch Quote Requests off: no column, and the search works. Switch it on: the layout has the column again.

## 5. Who and where (5, 8)

1. A head office with a manager and a branch with none: the branch shows the manager as inherited, and *Branch of* the head office.
2. As a reader who reaches the branch only: *Branch*, no name, no manager from above, and *Nobody assigned* finds it.
3. Orders by salesperson: the branch's orders are there for the head office's manager.

## 6. Custom field as a column (7, 9c, 11b)

Mark a choice field of an organization *Offer as list column*. *Admin* finds it in *Columns*, not shown. *Clerk*, without `custom_fields:read`, does not, and the order
answer has no `customFieldValues`. Remove the mark: the column goes; put it back: it returns in its place.

## 7. Quotes (9, 10)

Quotes with products A, A+B, A+B+C. Search A and B: the last two. Search the code of a variant: only quotes with that variant. A quote with no price is in no range, also not one from 0.
Sort by created and page through: none twice, none missing.

## 8. Projects (11)

The title opens the project. An unavailable value says so, also when sorted by.

## Commands

`tasks.md` names the test files of each pull request. Run them one path at a time:

```bash
pnpm run build:packages
pnpm --filter backend exec vitest run --maxWorkers=2 <path>
pnpm --filter admin exec vitest run --maxWorkers=2 <path>
```
