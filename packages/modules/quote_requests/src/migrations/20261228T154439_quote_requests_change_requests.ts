import { Migration } from '@mikro-orm/migrations';
import { beingChangedSql } from '../backend/services/change-request-state.js';

/**
 * Change requests (`specs/225-quote-decline-reasons/` data-model §2, §3, §5, §6; research R-04, R-16).
 *
 * - `quote_requests.change_requested_at` (the latest unanswered request) and
 *   `change_request_number` (`>= 0`, only grows; the check is added `not valid`).
 * - `qre_event_type_check` gains `change-requested`, re-added `not valid` as the base-quote migration
 *   left it.
 * - `quote_requests_being_changed_idx`, partial over the one definition of being changed, last.
 *
 * Nothing is backfilled: no quote has been changed before. `lock_timeout` is 3 s, so a busy table
 * fails the migration and changes nothing; run it again. Both tables are held in `access exclusive`
 * mode for the `alter`s and the index build — metadata changes, plus one scan of `quote_requests` for
 * an index that starts empty — until the migrator commits.
 *
 * `down()` sets the same timeout, locks both tables before it counts, and refuses while a change
 * request is stored — a quote numbering one, or a `change-requested` event. Otherwise it drops what
 * `up()` added and restores the event check, `not valid`, to its list before this migration, which
 * still takes `superseded` and `variant-completed`.
 */

const EVENT_TYPES_BEFORE = `'created','submitted','modified','approved','canceled','expired',
  'completed','customer-accepted-revision','customer-rejected-revision',
  're-submitted','note-added','pdf-sent','custom-field-carry-skipped','shared',
  'parties-changed','parties-filled','superseded','variant-completed'`;

export class Migration20261228T154439QuoteRequestsChangeRequests extends Migration {
  /**
   * Repair statement 2 of data-model §5, for a deployment where the previous release revised a quote
   * after this migration and so left its change request standing. Exact: a change request clears the
   * awaiting flag and only an answer sets it. Run it when only the new release is running; it changes
   * only rows that need it, so it is safe to run again.
   */
  static readonly CHANGE_REQUEST_REPAIR_SQL = `update quote_requests set change_requested_at = null
where change_requested_at is not null and awaiting_customer_revision_acceptance
  and status in ('Pending', 'Created from admin');`;

  override async up(): Promise<void> {
    this.addSql(`set local lock_timeout = '3s';`);
    this.addSql(`
      alter table "quote_requests"
        add column "change_requested_at" timestamptz null,
        add column "change_request_number" int not null default 0,
        add constraint "quote_requests_change_request_number_check" check ("change_request_number" >= 0) not valid;
    `);
    this.addSql(`
      alter table "quote_request_events"
        drop constraint "qre_event_type_check",
        add constraint "qre_event_type_check"
          check ("event_type" in (${EVENT_TYPES_BEFORE}, 'change-requested')) not valid;
    `);
    this.addSql(`
      create index "quote_requests_being_changed_idx" on "quote_requests" ("updated_at")
        where ${beingChangedSql()};
    `);
    this.addSql(`set local lock_timeout to default;`);
  }

  override async down(): Promise<void> {
    // Locked before the count, so no change request can be stored between the count and the drop;
    // counted before anything is queued, so a refusal changes nothing.
    await this.execute(`set local lock_timeout = '3s';`);
    await this.execute(`lock table "quote_requests", "quote_request_events" in access exclusive mode;`);
    const [counts] = (await this.execute(`
      select
        (select count(*) from "quote_requests" where "change_request_number" > 0)::int as "quotesWithChangeRequests",
        (select count(*) from "quote_request_events" where "event_type" = 'change-requested')::int as "changeRequestedEvents"
    `)) as Array<Record<'quotesWithChangeRequests' | 'changeRequestedEvents', number>>;
    const stored = Object.entries(counts ?? {}).filter(([, count]) => count > 0);
    if (stored.length > 0) {
      throw new Error(
        `Cannot revert the change requests: change requests are still stored ` +
          `(${stored.map(([what, count]) => `${what}: ${count}`).join(', ')}). Roll the code forward instead.`,
      );
    }

    this.addSql(`drop index if exists "quote_requests_being_changed_idx";`);
    this.addSql(`
      alter table "quote_request_events"
        drop constraint "qre_event_type_check",
        add constraint "qre_event_type_check" check ("event_type" in (${EVENT_TYPES_BEFORE})) not valid;
    `);
    this.addSql(`
      alter table "quote_requests"
        drop constraint if exists "quote_requests_change_request_number_check",
        drop column if exists "change_request_number",
        drop column if exists "change_requested_at";
    `);
    this.addSql(`set local lock_timeout to default;`);
  }
}
