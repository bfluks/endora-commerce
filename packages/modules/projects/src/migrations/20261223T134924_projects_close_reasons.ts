import { Migration } from '@mikro-orm/migrations';

/**
 * Close reasons (`specs/223-project-value-and-parties/` data-model §5,
 * research R-8, FR-036 – FR-041).
 *
 * - `project_win_reasons`: the list, in the shape of `project_loss_reasons`.
 *   **No row is seeded** (FR-036).
 * - `project_close_loss_reasons` and `project_close_win_reasons`: every reason
 *   a closed Project was closed for, keyed by the pair. `on delete cascade`
 *   from the Project, `on delete restrict` from the reason: a reason a Project
 *   holds is not deleted.
 * - `projects_reopen_clears_close_reasons`: when a Project's `state` becomes
 *   `open` from anything else, its rows of both tables go. The version
 *   deployed before this one reopens by clearing `loss_reason_id` alone, so
 *   without the trigger its leftovers would come back at the next close.
 *
 * `projects.loss_reason_id` and `projects_loss_reason_check` are unchanged:
 * the column keeps the first chosen reason in list order, and every read is
 * the join table united with the column for a lost Project, so no row is
 * backfilled (FR-041).
 *
 * `down()` drops the trigger, its function and the three tables: each lost
 * Project keeps its first reason; the further loss reasons and every win
 * reason are lost.
 */
export class Migration20261223T134924ProjectsCloseReasons extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create table if not exists "project_win_reasons" (
        "id" uuid not null default gen_random_uuid(),
        "code" text not null,
        "name" jsonb not null default '{}',
        "default_name" text not null,
        "is_system" boolean not null default false,
        "archived_at" timestamptz null,
        "position" int not null,
        "created_at" timestamptz not null default now(),
        "updated_at" timestamptz not null default now(),
        constraint "project_win_reasons_pkey" primary key ("id"),
        constraint "project_win_reasons_code_unique" unique ("code"),
        constraint "project_win_reasons_default_name_length_check" check (char_length("default_name") between 1 and 120)
      );
    `);
    for (const [table, column, target] of [
      ['project_close_loss_reasons', 'loss_reason_id', 'project_loss_reasons'],
      ['project_close_win_reasons', 'win_reason_id', 'project_win_reasons'],
    ] as const) {
      this.addSql(`
        create table if not exists "${table}" (
          "project_id" uuid not null,
          "${column}" uuid not null,
          constraint "${table}_pkey" primary key ("project_id", "${column}"),
          constraint "${table}_project_fk" foreign key ("project_id")
            references "projects" ("id") on delete cascade,
          constraint "${table}_reason_fk" foreign key ("${column}")
            references "${target}" ("id") on delete restrict
        );
      `);
      this.addSql(`create index if not exists "${table}_${column}_index" on "${table}" ("${column}");`);
    }
    this.addSql(`
      create or replace function "projects_reopen_clears_close_reasons"() returns trigger
        language plpgsql as $$
      begin
        delete from "project_close_loss_reasons" where "project_id" = new."id";
        delete from "project_close_win_reasons" where "project_id" = new."id";
        return null;
      end;
      $$;
    `);
    this.addSql(`drop trigger if exists "projects_reopen_clears_close_reasons" on "projects";`);
    this.addSql(`
      create trigger "projects_reopen_clears_close_reasons"
        after update of "state" on "projects"
        for each row
        when (new."state" = 'open' and old."state" is distinct from 'open')
        execute function "projects_reopen_clears_close_reasons"();
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`drop trigger if exists "projects_reopen_clears_close_reasons" on "projects";`);
    this.addSql(`drop function if exists "projects_reopen_clears_close_reasons"();`);
    this.addSql(`drop table if exists "project_close_win_reasons";`);
    this.addSql(`drop table if exists "project_close_loss_reasons";`);
    this.addSql(`drop table if exists "project_win_reasons";`);
  }
}
