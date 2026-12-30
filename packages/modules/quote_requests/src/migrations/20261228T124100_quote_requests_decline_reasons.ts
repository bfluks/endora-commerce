import { Migration } from '@mikro-orm/migrations';

/**
 * Decline reasons (`specs/225-quote-decline-reasons/` data-model §1, §2, §5, §6; research R-02,
 * R-06, R-16).
 *
 * - `quote_decline_reasons` — the platform-wide list, created **empty** (FR-004): unique `code`
 *   (`^[a-z0-9_]{1,64}$`, set once) and unique `lower(default_name)`.
 * - `quote_requests.decline_reason_id` — the reason of a decline or cancel, `on delete restrict`.
 * - `quote_requests.canceled_by` — `customer` or `admin`; `null` = not cancelled, or not recorded.
 * - Backfill of `canceled_by` for *Canceled* quotes by the one rule of data-model §5, read from the
 *   quote's **latest** `canceled` event: the payload's `canceledBy` when it is `customer` or
 *   `admin`; else `admin` for an administrator actor, `customer` for a customer actor; else
 *   nothing — an event that names nobody records nobody (DR-18). No reason is assigned and
 *   `cancellation_reason` is not touched (FR-024). `version` and `updated_at` are not written.
 * - Two partial indexes, created after both backfill passes: the reason's (the in-use check and
 *   the foreign key's own lookup) and the shared cancelled quotes' (the report of PR 6).
 *
 * **Order matters**, as in `20261216T084045_quote_requests_base_quote_chain.ts`. The event scan
 * runs first, under ordinary read locks, into a temporary table. Then the `alter` takes its
 * exclusive lock, and the first update reads only the temporary table. A second pass, after the
 * `alter`, fills quotes cancelled between the scan and the lock: it selects them by the moment of
 * cancelling, since a day before the scan, not by the moment of creating — an old quote may be
 * cancelled during the scan — and reads their events through `qre_rfq_created_idx`. A cancel writes
 * the quote and its event in one transaction, so once the `alter` holds `quote_requests` every such
 * transaction has ended or is waiting, and under `read committed` the second pass sees all that
 * ended.
 *
 * **The foreign key and the check are added `not valid`.** Every row is written after them or by
 * this migration's own updates, which they hold for; a validating scan of a busy table under the
 * migrator's `access exclusive` lock buys nothing. PostgreSQL enforces both on every new or changed
 * row.
 *
 * **`lock_timeout` is 3 s.** A busy table fails the migration fast and nothing is changed: run it
 * again when the table is quiet. No process stop is needed: the columns are additive, and what the
 * previous release still writes is read by the read port's event fallback and put right by the
 * re-runnable repair statement of data-model §5 (the module page and the changeset carry it).
 *
 * `down()` takes both tables in `access exclusive` mode (3 s `lock_timeout`) before it counts, and
 * refuses, before it changes anything, while a reason is stored — a row of the list or a
 * quote naming one — and names both counts. Otherwise it drops the indexes, the columns and the
 * table; `canceled_by` is lost and the next `up()` derives it again.
 */

/**
 * The closer of each quote among `events`, from its latest `canceled` event (data-model §5). The
 * same rule as the repair statement and `quote-request-read-port.ts`; `null` = not recorded.
 */
function closersFrom(events: string): string {
  return `
    select distinct on (e."quote_request_id") e."quote_request_id",
           case when e."payload" ->> 'canceledBy' in ('customer', 'admin') then e."payload" ->> 'canceledBy'
                when e."actor_admin_user_id" is not null then 'admin'
                when e."actor_customer_account_id" is not null then 'customer'
           end as "closer"
      from ${events}
     order by e."quote_request_id", e."created_at" desc, e."id" desc`;
}

/** Writes each recorded closer of `closers` onto its *Canceled* quote that has none yet. */
function applyClosers(closers: string): string {
  return `
    update "quote_requests" q
       set "canceled_by" = c."closer"
      from ${closers} c
     where q."id" = c."quote_request_id"
       and c."closer" is not null
       and q."canceled_by" is null
       and q."status" = 'Canceled';`;
}

export class Migration20261228T124100QuoteRequestsDeclineReasons extends Migration {
  /**
   * Repair statement 1 of data-model §5, for a deployment where the previous release ran after this
   * migration (a rolling deploy, or a code rollback) and closed quotes without `canceled_by`. Run it
   * when only the new release is running; it changes only rows that need it, so it is safe to run
   * again. The module page and the changeset print the same statement.
   */
  static readonly CANCELED_BY_REPAIR_SQL = `update quote_requests q set canceled_by = c.closer
from (
  select distinct on (e.quote_request_id) e.quote_request_id,
    case when e.payload->>'canceledBy' in ('customer', 'admin') then e.payload->>'canceledBy'
         when e.actor_admin_user_id is not null then 'admin'
         when e.actor_customer_account_id is not null then 'customer' end as closer
  from quote_request_events e join quote_requests x on x.id = e.quote_request_id
  where e.event_type = 'canceled' and x.status = 'Canceled' and x.canceled_by is null
  order by e.quote_request_id, e.created_at desc, e.id desc
) c
where q.id = c.quote_request_id and c.closer is not null and q.canceled_by is null and q.status = 'Canceled';`;

  override async up(): Promise<void> {
    // 1. A busy table fails fast; nothing is changed.
    this.addSql(`set local lock_timeout = '3s';`);

    // 2. The start, then the scan, under ordinary read locks.
    this.addSql(
      `create temporary table "decline_reasons_scan" on commit drop as select clock_timestamp() as "started_at";`,
    );
    this.addSql(
      `create temporary table "decline_reasons_closers" on commit drop as ${closersFrom(
        `"quote_request_events" e
          join "quote_requests" x on x."id" = e."quote_request_id"
         where e."event_type" = 'canceled' and x."status" = 'Canceled'`,
      )};`,
    );

    // 3. The list, then `quote_requests`: the columns, the foreign key and the check.
    this.addSql(`
      create table "quote_decline_reasons" (
        "id" uuid not null,
        "code" text not null,
        "default_name" varchar(120) not null,
        "name" jsonb not null default '{}'::jsonb,
        "position" int not null,
        "archived_at" timestamptz null,
        "created_at" timestamptz not null,
        "updated_at" timestamptz not null,
        constraint "quote_decline_reasons_pkey" primary key ("id"),
        constraint "quote_decline_reasons_code_check" check ("code" ~ '^[a-z0-9_]{1,64}$'),
        constraint "quote_decline_reasons_default_name_check" check (btrim("default_name") <> '')
      );
    `);
    this.addSql(`create unique index "quote_decline_reasons_code_uq" on "quote_decline_reasons" ("code");`);
    this.addSql(
      `create unique index "quote_decline_reasons_default_name_uq" on "quote_decline_reasons" (lower("default_name"));`,
    );
    this.addSql(`
      alter table "quote_requests"
        add column "decline_reason_id" uuid null,
        add column "canceled_by" varchar(16) null,
        add constraint "quote_requests_decline_reason_fk" foreign key ("decline_reason_id")
          references "quote_decline_reasons" ("id") on delete restrict not valid,
        add constraint "quote_requests_canceled_by_check"
          check ("canceled_by" is null or "canceled_by" in ('customer', 'admin')) not valid;
    `);

    // 4. Apply from the temporary table: no read of `quote_request_events` under the lock.
    this.addSql(applyClosers(`"decline_reasons_closers"`));

    // 5. The second pass, after the `alter`: quotes cancelled since the scan, by index.
    this.addSql(
      applyClosers(`(${closersFrom(`"quote_requests" n
          join "quote_request_events" e on e."quote_request_id" = n."id"
         where n."status" = 'Canceled'
           and n."canceled_by" is null
           and n."canceled_at" >= (select "started_at" from "decline_reasons_scan") - interval '1 day'
           and e."event_type" = 'canceled'`)})`),
    );

    // 6. The partial indexes, after both passes.
    this.addSql(`
      create index "quote_requests_decline_reason_idx" on "quote_requests" ("decline_reason_id")
        where "decline_reason_id" is not null;
    `);
    this.addSql(`
      create index "quote_requests_canceled_at_idx" on "quote_requests" ("canceled_at", "decline_reason_id", "canceled_by")
        where "status" = 'Canceled' and "shared_with_customer";
    `);

    this.addSql(`set local lock_timeout to default;`);
  }

  override async down(): Promise<void> {
    // Locked before the count, in the migration's transaction, so no reason can be stored between
    // the count and the drop; counted before anything is queued, so a refusal changes nothing.
    await this.execute(`set local lock_timeout = '3s';`);
    await this.execute(`lock table "quote_requests", "quote_decline_reasons" in access exclusive mode;`);
    const [counts] = (await this.execute(`
      select
        (select count(*) from "quote_decline_reasons")::int as "declineReasons",
        (select count(*) from "quote_requests" where "decline_reason_id" is not null)::int as "quotesWithReason"
    `)) as Array<Record<'declineReasons' | 'quotesWithReason', number>>;
    const stored = Object.entries(counts ?? {}).filter(([, count]) => count > 0);
    if (stored.length > 0) {
      throw new Error(
        `Cannot revert the decline reasons: reasons are still stored ` +
          `(${stored.map(([what, count]) => `${what}: ${count}`).join(', ')}). Roll the code forward instead.`,
      );
    }

    this.addSql(`drop index if exists "quote_requests_canceled_at_idx";`);
    this.addSql(`drop index if exists "quote_requests_decline_reason_idx";`);
    this.addSql(`
      alter table "quote_requests"
        drop constraint if exists "quote_requests_canceled_by_check",
        drop constraint if exists "quote_requests_decline_reason_fk",
        drop column if exists "canceled_by",
        drop column if exists "decline_reason_id";
    `);
    this.addSql(`drop table if exists "quote_decline_reasons";`);
    this.addSql(`set local lock_timeout to default;`);
  }
}
