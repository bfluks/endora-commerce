import { Migration } from '@mikro-orm/migrations';

/**
 * The override by hand of a Project's value (`specs/223-project-value-and-parties/`
 * data-model DM-4, research R-6).
 *
 * - `value_overridden`: a person chose, on this Project, to put the manual value
 *   (`value_amount`, `value_currency`) in effect while automatic values are on.
 *   Every existing Project starts automatic: an amount typed before the setting is
 *   not an override (FR-004).
 * - `projects_value_override_needs_amount`: an override holds an amount.
 * - The trigger of the same name runs **before** the check, on every insert and
 *   update, and sets the flag to false whenever the amount is null. The version
 *   deployed before this one clears a value without knowing the flag (a `PATCH`
 *   with `value: null`, a merge that takes an empty value); the check alone would
 *   turn those writes into a failure during a rolling deployment or after a
 *   rollback. With the trigger they succeed and leave the Project automatic, and
 *   an amount written after that does not bring the override back. It writes no
 *   history: the module's own code sets the flag itself and records it.
 *
 * A column with a constant default rewrites no table. `down()` drops the trigger,
 * its function, the check and the column: overridden Projects return to automatic
 * with their amount kept as the manual value.
 *
 * Registration is a regeneration: run `pnpm --filter backend run composer:generate`
 * and commit the result.
 */
export class Migration20261228T115328ProjectsValueOverride extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "projects" add column if not exists "value_overridden" boolean not null default false;`);
    this.addSql(`create or replace function "projects_value_override_needs_amount"() returns trigger
      language plpgsql as $$
      begin
        if new."value_amount" is null then
          new."value_overridden" := false;
        end if;
        return new;
      end;
      $$;`);
    this.addSql(`drop trigger if exists "projects_value_override_needs_amount" on "projects";`);
    this.addSql(`create trigger "projects_value_override_needs_amount"
      before insert or update on "projects"
      for each row execute function "projects_value_override_needs_amount"();`);
    this.addSql(`do $$ begin
      if not exists (select 1 from pg_constraint where conname = 'projects_value_override_needs_amount') then
        alter table "projects" add constraint "projects_value_override_needs_amount"
          check (not "value_overridden" or "value_amount" is not null);
      end if;
    end $$;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop trigger if exists "projects_value_override_needs_amount" on "projects";`);
    this.addSql(`drop function if exists "projects_value_override_needs_amount"();`);
    this.addSql(`alter table "projects" drop constraint if exists "projects_value_override_needs_amount";`);
    this.addSql(`alter table "projects" drop column if exists "value_overridden";`);
  }
}
