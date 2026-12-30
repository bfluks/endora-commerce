import { Migration } from '@mikro-orm/migrations';

/**
 * A Task may be linked to an Organization (`specs/226-department-tasks/`
 * FR-001, `data-model.md` §1): the kind check of `task_record_links` gains
 * `'organization'`. No column is added; the unique key and the
 * `(record_kind, record_id)` index already serve the tab, its count and a
 * merge.
 *
 * The new check is added `not valid` and then validated. That does not shorten
 * any lock: every migration of a run shares one transaction, so the `access
 * exclusive` lock the `drop constraint` takes holds `task_record_links` against
 * reads and writes until the whole run commits, and the validation reads the
 * existing rows under it.
 *
 * `down()` **deletes every link of kind `organization`**, since the former
 * check cannot hold them, and restores that check.
 */
export class Migration20261230T114651TasksOrganizationLinks extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "task_record_links" drop constraint "task_record_links_record_kind_check";`);
    this.addSql(
      `alter table "task_record_links" add constraint "task_record_links_record_kind_check" check ("record_kind" in ('opportunity', 'order', 'quote_request', 'organization')) not valid;`,
    );
    this.addSql(`alter table "task_record_links" validate constraint "task_record_links_record_kind_check";`);
  }

  override async down(): Promise<void> {
    this.addSql(`delete from "task_record_links" where "record_kind" = 'organization';`);
    this.addSql(`alter table "task_record_links" drop constraint "task_record_links_record_kind_check";`);
    this.addSql(
      `alter table "task_record_links" add constraint "task_record_links_record_kind_check" check ("record_kind" in ('opportunity', 'order', 'quote_request'));`,
    );
  }
}
