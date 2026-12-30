import { Migration } from '@mikro-orm/migrations';

/**
 * `specs/228-bulk-owner-reassignment/` data-model §2, research R-9 — the place
 * of a sales representative in an organisation's order of representatives.
 *
 * `organization_sales_rep_assignments.ordered_at` is what the default assignee
 * of a new opportunity and the representatives tab sort by, earliest first, the
 * administrator's id breaking a tie. A replacement gives the person who takes
 * over the earliest place of those replaced, so new records that went to them
 * go to their successor. `created_at` keeps the true date of assignment, which
 * the screen shows as such.
 *
 * - **The column** is added `not null default now()`: a constant default, so
 *   PostgreSQL stores it in the catalogue and rewrites no row. Every writer that
 *   does not name it puts the row last.
 * - **The backfill** is `ordered_at = created_at`, which keeps today's order
 *   (until now the order *was* `created_at`). It runs with the reach governor's
 *   update trigger disabled: that statement trigger rebuilds the governor rows
 *   of every organisation the statement touched — all of them here — for a
 *   column the governor does not read. `alter table … disable trigger` holds a
 *   lock that keeps every other writer of the table out until the migration
 *   commits, so no assignment change can miss its maintenance meanwhile, and
 *   the trigger is enabled again in the same transaction.
 * - **The index** `(organization_id, ordered_at, id)` serves the ordered read of
 *   one organisation's representatives.
 *
 * `down()` drops the index and the column; nothing else reads them.
 *
 * Registration is a regeneration: `pnpm --filter backend run composer:generate`.
 */
export class Migration20261230T150858OrganizationsSalesRepOrderedAt extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table "organization_sales_rep_assignments" add column if not exists "ordered_at" timestamptz not null default now();`,
    );
    this.addSql(
      `alter table "organization_sales_rep_assignments" disable trigger "organization_reach_governor_assignments_update";`,
    );
    this.addSql(
      `update "organization_sales_rep_assignments" set "ordered_at" = "created_at" where "ordered_at" is distinct from "created_at";`,
    );
    this.addSql(
      `alter table "organization_sales_rep_assignments" enable trigger "organization_reach_governor_assignments_update";`,
    );
    this.addSql(
      `create index if not exists "orgsa_organization_ordered_idx" on "organization_sales_rep_assignments" ("organization_id", "ordered_at", "id");`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "orgsa_organization_ordered_idx";`);
    this.addSql(`alter table "organization_sales_rep_assignments" drop column if exists "ordered_at";`);
  }
}
