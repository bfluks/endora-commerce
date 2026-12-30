import type { ReactNode } from 'react';
import type { QuoteLineCatalog, QuoteLineCatalogEntry } from '@endora-commerce/contracts';
import { TableCell, TableHead } from '@endora-commerce/admin-kit/ui';

/**
 * `specs/208-quote-line-editing/` (FR-005, FR-006; contracts/admin-ui.md §2a) — one cell per
 * configured attribute column, in setting order, each at least 8rem wide. A column the line has no
 * value for, a line not answered yet, and a line answered with the neutral entry (deleted, or hidden
 * from the admin) all show an empty cell.
 */
export interface LineAttributeCellsProps {
  readonly columns: QuoteLineCatalog['columns'];
  readonly entry: QuoteLineCatalogEntry | null;
}

export function LineAttributeCells({ columns, entry }: LineAttributeCellsProps): ReactNode {
  const values = entry?.exists === true ? entry.values : {};
  return columns.map((column) => (
    <TableCell key={column.key} className="min-w-[8rem]" data-attribute-column={column.key}>
      {values[column.key] ?? ''}
    </TableCell>
  ));
}

/** The header cells of the configured attribute columns. */
export function LineAttributeHeads({ columns }: { readonly columns: QuoteLineCatalog['columns'] }): ReactNode {
  return columns.map((column) => (
    <TableHead key={column.key} className="min-w-[8rem]" scope="col">
      {column.label}
    </TableHead>
  ));
}
