import { Migration } from '@mikro-orm/migrations';

/**
 * The stored computed value of a Project (`specs/223-project-value-and-parties/`
 * data-model DM-3, research R-2, R-4).
 *
 * - `computed_amount`, `computed_currency`, `computed_source`, `computed_agreement`,
 *   `computed_quote_request_id`: the figure the sweep stored and where it comes
 *   from. Source `quote` without an amount is the *awaiting* state: Quote Requests
 *   was off when the Project was computed.
 * - `computed_at`: when the stored read **began**, so an earlier pass never
 *   overwrites a later one; `value_retry_at`: not tried before this moment, after
 *   a failure.
 * - `value_revision` (from 1) is raised by whatever may change the figure;
 *   `computed_revision` (from 0) is the revision the figure was computed at. A
 *   Project is **due** while they differ, so the defaults make every existing
 *   Project due without a data migration; nothing is computed until automatic
 *   values are on.
 * - The checks keep the figure whole; the three partial indexes serve the
 *   sweep's three steps (due, awaiting, least recently checked) and leave merged
 *   Projects out.
 *
 * Columns with constant defaults rewrite no table. `down()` drops them; manual
 * values (`value_amount`, `value_currency`) are not touched either way.
 *
 * Registration is a regeneration: run `pnpm --filter backend run composer:generate`
 * and commit the result.
 */
export class Migration20261228T081925ProjectsComputedValue extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "projects"
      add column if not exists "computed_amount" numeric(18,2) null,
      add column if not exists "computed_currency" char(3) null,
      add column if not exists "computed_source" text null,
      add column if not exists "computed_agreement" text null,
      add column if not exists "computed_quote_request_id" uuid null,
      add column if not exists "computed_at" timestamptz null,
      add column if not exists "value_retry_at" timestamptz null,
      add column if not exists "value_revision" integer not null default 1,
      add column if not exists "computed_revision" integer not null default 0;`);
    this.addSql(`do $$ begin
      if not exists (select 1 from pg_constraint where conname = 'projects_computed_source') then
        alter table "projects" add constraint "projects_computed_source"
          check ("computed_source" in ('orders', 'quote'));
      end if;
      if not exists (select 1 from pg_constraint where conname = 'projects_computed_agreement') then
        alter table "projects" add constraint "projects_computed_agreement"
          check ("computed_agreement" in ('agreed', 'partial', 'none'));
      end if;
      if not exists (select 1 from pg_constraint where conname = 'projects_computed_amount_with_currency') then
        alter table "projects" add constraint "projects_computed_amount_with_currency"
          check (("computed_amount" is null) = ("computed_currency" is null));
      end if;
      if not exists (select 1 from pg_constraint where conname = 'projects_computed_amount_needs_source') then
        alter table "projects" add constraint "projects_computed_amount_needs_source"
          check ("computed_source" is not null or "computed_amount" is null);
      end if;
      if not exists (select 1 from pg_constraint where conname = 'projects_computed_orders_have_amount') then
        alter table "projects" add constraint "projects_computed_orders_have_amount"
          check ("computed_source" is distinct from 'orders' or "computed_amount" is not null);
      end if;
      if not exists (select 1 from pg_constraint where conname = 'projects_computed_agreement_of_quote') then
        alter table "projects" add constraint "projects_computed_agreement_of_quote"
          check ("computed_agreement" is null or "computed_source" = 'quote');
      end if;
      if not exists (select 1 from pg_constraint where conname = 'projects_computed_quote_named') then
        alter table "projects" add constraint "projects_computed_quote_named"
          check (("computed_quote_request_id" is not null)
            = ("computed_source" is not distinct from 'quote' and "computed_amount" is not null));
      end if;
    end $$;`);
    this.addSql(
      `create index if not exists "projects_value_due_idx" on "projects" (("value_revision" > 1) desc, "id") ` +
        `where "computed_revision" <> "value_revision" and "merged_into_project_id" is null;`,
    );
    this.addSql(
      `create index if not exists "projects_value_awaiting_idx" on "projects" ("id") ` +
        `where "computed_source" = 'quote' and "computed_amount" is null and "merged_into_project_id" is null;`,
    );
    this.addSql(
      `create index if not exists "projects_value_checked_idx" on "projects" ("computed_at" nulls first) ` +
        `where "merged_into_project_id" is null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "projects_value_checked_idx";`);
    this.addSql(`drop index if exists "projects_value_awaiting_idx";`);
    this.addSql(`drop index if exists "projects_value_due_idx";`);
    this.addSql(`alter table "projects"
      drop constraint if exists "projects_computed_quote_named",
      drop constraint if exists "projects_computed_agreement_of_quote",
      drop constraint if exists "projects_computed_orders_have_amount",
      drop constraint if exists "projects_computed_amount_needs_source",
      drop constraint if exists "projects_computed_amount_with_currency",
      drop constraint if exists "projects_computed_agreement",
      drop constraint if exists "projects_computed_source";`);
    this.addSql(`alter table "projects"
      drop column if exists "computed_revision",
      drop column if exists "value_revision",
      drop column if exists "value_retry_at",
      drop column if exists "computed_at",
      drop column if exists "computed_quote_request_id",
      drop column if exists "computed_agreement",
      drop column if exists "computed_source",
      drop column if exists "computed_currency",
      drop column if exists "computed_amount";`);
  }
}
