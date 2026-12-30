import { Migration } from '@mikro-orm/migrations';

/**
 * The calendar reads a range of due days across every status
 * (`specs/226-department-tasks/` research R14, `data-model.md` §4), which the
 * `(status, due_on)` index does not serve: an index on `due_on` alone, of the
 * Tasks that have one. No column is added and nothing is rewritten.
 *
 * Building it holds writes to `tasks` for as long as it reads the table — well
 * under a second at 20 000 rows; the upgrade notes say so.
 */
export class Migration20261230T140045TasksDueOnIndex extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create index "tasks_due_on_index" on "tasks" ("due_on") where "due_on" is not null;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "tasks_due_on_index";`);
  }
}
