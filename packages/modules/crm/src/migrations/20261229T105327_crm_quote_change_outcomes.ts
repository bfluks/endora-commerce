import { Migration } from '@mikro-orm/migrations';

/**
 * The outcomes of the two change triggers (`specs/225-quote-decline-reasons/` data-model.md §4,
 * research R-13): one table, `crm_quote_change_outcomes`, keyed by the trigger and its occurrence.
 * `crm_quote_trigger_outcomes` and its unique index are not touched, so the release before runs
 * on this schema unchanged.
 *
 * The table is new and empty, so its checks and its foreign key are created valid; the foreign
 * key comes last, after the indexes, and takes `crm_opportunities` only for that statement. A
 * `lock_timeout` of 3 s makes a busy table fail the migration fast instead of queueing readers.
 *
 * `down()` takes `crm_opportunities`, then the table, then counts, and refuses while it holds a
 * row: those outcomes would be lost, and with them what stops a repeated event moving a card
 * again. `crm_opportunities` first, in access exclusive mode, because dropping the table takes it
 * so anyway (its foreign key): taken after the child, it deadlocks with a writer that locked an
 * opportunity and then writes its outcome. Opportunities cannot be read meanwhile.
 */
export class Migration20261229T105327CrmQuoteChangeOutcomes extends Migration {
  override async up(): Promise<void> {
    this.addSql(`set local lock_timeout = '3s';`);
    this.addSql(`
      create table "crm_quote_change_outcomes" (
        "id" uuid not null default gen_random_uuid(),
        "opportunity_id" uuid not null,
        "quote_request_id" uuid not null,
        "trigger_code" varchar(64) not null,
        "occurrence" integer not null,
        "target_status_code" varchar(64) null,
        "outcome" varchar(16) not null,
        "detail" varchar(64) null,
        "occurred_at" timestamptz not null,
        constraint "crm_quote_change_outcomes_pkey" primary key ("id"),
        constraint "crm_quote_change_outcomes_trigger_check"
          check ("trigger_code" in ('change_requested', 'change_answered')),
        constraint "crm_quote_change_outcomes_occurrence_check" check ("occurrence" >= 1),
        constraint "crm_quote_change_outcomes_outcome_check"
          check ("outcome" in ('applied', 'unmapped', 'ignored_closed', 'skipped')),
        constraint "crm_quote_change_outcomes_detail_check"
          check (("outcome" = 'skipped') = ("detail" is not null))
      );
    `);
    this.addSql(
      `create index "crm_quote_change_outcomes_opportunity_occurred_at_index" on "crm_quote_change_outcomes" ("opportunity_id", "occurred_at");`,
    );
    this.addSql(
      `create unique index "crm_quote_change_outcomes_opportunity_trigger_occurrence_unique" on "crm_quote_change_outcomes" ("opportunity_id", "trigger_code", "occurrence") where "outcome" <> 'skipped';`,
    );
    this.addSql(`
      alter table "crm_quote_change_outcomes"
        add constraint "crm_quote_change_outcomes_opportunity_fk" foreign key ("opportunity_id")
          references "crm_opportunities" ("id") on delete cascade;
    `);
    this.addSql(`set local lock_timeout to default;`);
  }

  override async down(): Promise<void> {
    await this.execute(`set local lock_timeout = '3s'`);
    await this.execute(`lock table "crm_opportunities" in access exclusive mode`);
    await this.execute(`lock table "crm_quote_change_outcomes" in access exclusive mode`);
    const [row] = (await this.execute(`select count(*)::int as "n" from "crm_quote_change_outcomes"`)) as Array<{ n: number }>;
    const stored = row?.n ?? 0;
    if (stored > 0) {
      throw new Error(
        `crm: down() of ${this.constructor.name} refused — crm_quote_change_outcomes holds ${stored} outcome(s) of the change triggers; roll forward instead.`,
      );
    }
    this.addSql(`drop table "crm_quote_change_outcomes";`);
    this.addSql(`set local lock_timeout to default;`);
  }
}
