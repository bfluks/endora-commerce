import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { rfqEventTypeSchema } from '@endora-commerce/contracts';
import {
  Migration20261228T124100QuoteRequestsDeclineReasons,
  Migration20261228T154439QuoteRequestsChangeRequests,
} from '@endora-commerce/mod-quote-requests/migrations';
import { setupMigratorTestDb, type TestDb } from '../../helpers/test-db.js';

/**
 * `specs/225-quote-decline-reasons/` T004 (data-model §1, §2, §5, §6; DR-18) — the decline-reason
 * list, the two new columns of `quote_requests`, the backfill of `canceled_by` and the repair
 * statement for rows a previous release left behind.
 *
 * The file drives the migration on its own clone of the template (`setupMigratorTestDb`), because
 * the second-pass case needs committed rows written by another connection while the migration
 * waits for the table. Every case starts from the schema before the migration and applies it itself.
 */
const CANCELED_BY_REPAIR_SQL = Migration20261228T124100QuoteRequestsDeclineReasons.CANCELED_BY_REPAIR_SQL;
const CHANGE_REQUEST_REPAIR_SQL = Migration20261228T154439QuoteRequestsChangeRequests.CHANGE_REQUEST_REPAIR_SQL;

describe('quote_requests — decline reasons (migration)', () => {
  let db: TestDb;
  let url: string;
  const clients: Client[] = [];
  /** Every decline reason a case inserted, so a revert removes those and no other row. */
  const madeReasons: string[] = [];

  beforeAll(async () => {
    db = await setupMigratorTestDb();
    url = String(db.orm.config.get('clientUrl'));
  });
  afterEach(async () => {
    for (const client of clients.splice(0)) await client.end().catch(() => undefined);
  });
  afterAll(async () => db.close());

  async function connect(): Promise<Client> {
    const client = new Client({ connectionString: url });
    await client.connect();
    clients.push(client);
    return client;
  }

  function migration(): Migration20261228T124100QuoteRequestsDeclineReasons {
    return new Migration20261228T124100QuoteRequestsDeclineReasons(db.orm.em.getDriver(), db.orm.config);
  }

  async function queries(direction: 'up' | 'down'): Promise<string[]> {
    const subject = migration();
    await subject[direction]();
    return subject.getQueries().map((query) => String(query));
  }

  /** `down()` as the migrator runs it: its own statements and the queued ones, in one transaction. */
  async function revert(): Promise<void> {
    const driver = db.orm.em.getDriver();
    await driver.getConnection().transactional(async (trx) => {
      const subject = migration();
      subject.setTransactionContext(trx);
      await subject.down();
      for (const query of subject.getQueries()) await driver.execute(String(query), [], 'run', trx);
    });
  }

  async function inTransaction(client: Client, statements: readonly string[]): Promise<void> {
    await client.query('begin');
    try {
      for (const statement of statements) await client.query(statement);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  }

  async function applied(client: Client): Promise<boolean> {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from information_schema.tables where table_name = 'quote_decline_reasons'`,
    );
    return rows[0]!.n === 1;
  }

  /** The schema before the migration, whatever the case before left. */
  async function reverted(): Promise<Client> {
    const client = await connect();
    if (await applied(client)) {
      await client.query(`update "quote_requests" set "decline_reason_id" = null where "decline_reason_id" = any($1::uuid[])`, [
        madeReasons,
      ]);
      await client.query(`delete from "quote_decline_reasons" where "id" = any($1::uuid[])`, [madeReasons]);
      await revert();
    }
    return client;
  }

  async function insertQuote(
    client: Client,
    options: { status?: string; createdAt?: string; canceledAt?: string | null; reason?: string | null } = {},
  ): Promise<string> {
    const id = randomUUID();
    await client.query(
      `insert into "quote_requests"
         ("id", "organization_id", "customer_account_id", "status", "version", "created_at", "updated_at",
          "business_id", "currency", "canceled_at", "cancellation_reason")
       values ($1, $2, $3, $4, 3, ${options.createdAt ?? 'now()'}, '2026-01-02T03:04:05Z', $5, 'PLN',
               ${options.canceledAt === undefined ? 'now()' : options.canceledAt === null ? 'null' : options.canceledAt}, $6)`,
      [id, randomUUID(), randomUUID(), options.status ?? 'Canceled', `QR-${id}`, options.reason ?? null],
    );
    return id;
  }

  async function insertCanceledEvent(
    client: Client,
    quoteRequestId: string,
    payload: unknown,
    actor: { admin?: boolean; customer?: boolean } = {},
    createdAt = 'now()',
  ): Promise<void> {
    await client.query(
      `insert into "quote_request_events"
         ("id", "quote_request_id", "event_type", "actor_admin_user_id", "actor_customer_account_id", "payload", "created_at")
       values ($1, $2, 'canceled', $3, $4, $5::jsonb, ${createdAt})`,
      [randomUUID(), quoteRequestId, actor.admin ? randomUUID() : null, actor.customer ? randomUUID() : null, JSON.stringify(payload)],
    );
  }

  async function closerOf(client: Client, id: string): Promise<string | null> {
    const { rows } = await client.query<{ closer: string | null }>(
      `select "canceled_by" as closer from "quote_requests" where "id" = $1`,
      [id],
    );
    return rows[0]!.closer;
  }

  async function constraint(client: Client, name: string): Promise<{ convalidated: boolean; def: string } | undefined> {
    const { rows } = await client.query<{ convalidated: boolean; def: string }>(
      `select convalidated, pg_get_constraintdef(oid) as def from pg_constraint where conname = $1`,
      [name],
    );
    return rows[0];
  }

  async function refused(client: Client, sql: string, params: unknown[], pattern: RegExp): Promise<void> {
    await client.query('begin');
    await expect(client.query(sql, params)).rejects.toThrow(pattern);
    await client.query('rollback');
  }

  it('creates an empty list; the reason column restricts a delete, both new constraints are not valid and enforced', async () => {
    const client = await reverted();
    await inTransaction(client, await queries('up'));

    const { rows: empty } = await client.query<{ n: number }>(`select count(*)::int as n from "quote_decline_reasons"`);
    expect(empty[0]).toEqual({ n: 0 });
    for (const name of ['quote_requests_decline_reason_fk', 'quote_requests_canceled_by_check']) {
      expect((await constraint(client, name))?.convalidated, name).toBe(false);
    }
    const { rows: indexes } = await client.query<{ indexname: string; indexdef: string }>(
      `select indexname, indexdef from pg_indexes
        where indexname in ('quote_requests_decline_reason_idx', 'quote_requests_canceled_at_idx') order by indexname`,
    );
    expect(indexes.map((row) => row.indexdef)).toEqual([
      expect.stringMatching(
        /\(canceled_at, decline_reason_id, canceled_by\) WHERE \(\(\(status\)::text = 'Canceled'::text\) AND shared_with_customer\)/,
      ),
      expect.stringMatching(/\(decline_reason_id\) WHERE \(decline_reason_id IS NOT NULL\)/),
    ]);

    const reason = randomUUID();
    madeReasons.push(reason);
    await client.query(
      `insert into "quote_decline_reasons" ("id", "code", "default_name", "position", "created_at", "updated_at")
       values ($1, 'price', 'Price', 10, now(), now())`,
      [reason],
    );
    const quote = await insertQuote(client);
    await client.query(`update "quote_requests" set "decline_reason_id" = $2, "canceled_by" = 'customer' where "id" = $1`, [quote, reason]);
    await refused(client, `delete from "quote_decline_reasons" where "id" = $1`, [reason], /quote_requests_decline_reason_fk/);
    await refused(client, `update "quote_requests" set "canceled_by" = 'system' where "id" = $1`, [quote], /quote_requests_canceled_by_check/);
    await refused(client, `update "quote_requests" set "decline_reason_id" = $2 where "id" = $1`, [quote, randomUUID()], /quote_requests_decline_reason_fk/);
    await refused(
      client,
      `insert into "quote_decline_reasons" ("id", "code", "default_name", "position", "created_at", "updated_at") values ($1, 'other', 'PRICE', 20, now(), now())`,
      [randomUUID()],
      /quote_decline_reasons_default_name_uq/,
    );
    await refused(
      client,
      `insert into "quote_decline_reasons" ("id", "code", "default_name", "position", "created_at", "updated_at") values ($1, 'Bad-Code', 'Other', 20, now(), now())`,
      [randomUUID()],
      /quote_decline_reasons_code_check/,
    );
    await client.query(`delete from "quote_requests" where "id" = $1`, [quote]);
    await client.query(`delete from "quote_decline_reasons" where "id" = $1`, [reason]);
  });

  it('backfills who closed each cancelled quote by the rule of data-model §5, and nothing else', async () => {
    const client = await reverted();
    const at = (minutes: number): string => `now() - interval '${minutes} minutes'`;

    const fromPayload = await insertQuote(client, { reason: 'Too expensive' });
    await insertCanceledEvent(client, fromPayload, { type: 'canceled', canceledBy: 'customer', reason: 'Too expensive' }, { admin: true });
    const adminActor = await insertQuote(client);
    await insertCanceledEvent(client, adminActor, { type: 'canceled' }, { admin: true });
    const customerActor = await insertQuote(client);
    await insertCanceledEvent(client, customerActor, { type: 'canceled' }, { customer: true });
    const latestOfTwo = await insertQuote(client);
    await insertCanceledEvent(client, latestOfTwo, { type: 'canceled', canceledBy: 'customer' }, {}, at(10));
    await insertCanceledEvent(client, latestOfTwo, { type: 'canceled', canceledBy: 'admin' }, {}, at(5));
    const namesNobody = await insertQuote(client);
    await insertCanceledEvent(client, namesNobody, { type: 'canceled', reason: null });
    const invalidCloser = await insertQuote(client);
    await insertCanceledEvent(client, invalidCloser, { type: 'canceled', canceledBy: 'system' });
    const notAnObject = await insertQuote(client);
    await insertCanceledEvent(client, notAnObject, ['admin']);
    const withoutEvent = await insertQuote(client, { reason: 'Migrated from rejected' });
    // Not *Canceled*: a closer recorded in history writes nothing onto it.
    const completed = await insertQuote(client, { status: 'Completed' });
    await insertCanceledEvent(client, completed, { type: 'canceled', canceledBy: 'customer' }, { customer: true });

    const ids = [fromPayload, adminActor, customerActor, latestOfTwo, namesNobody, invalidCloser, notAnObject, withoutEvent, completed];
    const snapshot = async () =>
      (
        await client.query(
          `select "id", "version", "updated_at", "cancellation_reason" from "quote_requests" where "id" = any($1::uuid[]) order by "id"`,
          [ids],
        )
      ).rows;
    const before = await snapshot();

    const up = await queries('up');
    await client.query('begin');
    for (const statement of up) await client.query(statement);
    // A second run of both backfill passes on the same transaction changes nothing.
    const backfill = up.filter((statement) => /^\s*update "quote_requests" q/.test(statement));
    expect(backfill).toHaveLength(2);
    for (const statement of backfill) expect((await client.query(statement)).rowCount).toBe(0);
    await client.query('commit');

    expect(await closerOf(client, fromPayload)).toBe('customer');
    expect(await closerOf(client, adminActor)).toBe('admin');
    expect(await closerOf(client, customerActor)).toBe('customer');
    expect(await closerOf(client, latestOfTwo)).toBe('admin');
    for (const unknown of [namesNobody, invalidCloser, notAnObject, withoutEvent, completed]) {
      expect(await closerOf(client, unknown)).toBeNull();
    }
    // Nobody edited these quotes: version, update date and the free text stay; no reason is guessed.
    expect(await snapshot()).toEqual(before);
    const { rows } = await client.query(
      `select count(*)::int as n from "quote_requests" where "id" = any($1::uuid[]) and "decline_reason_id" is not null`,
      [ids],
    );
    expect(rows[0]).toEqual({ n: 0 });
  });

  it('fills an old quote cancelled by a transaction open during the scan, committed while the alter waits for it', async () => {
    const client = await reverted();
    const old = await insertQuote(client, { status: 'Pending', createdAt: `now() - interval '400 days'`, canceledAt: null });
    const up = await queries('up');
    const firstAlter = up.findIndex((statement) => /alter table "quote_requests"/.test(statement));
    expect(firstAlter).toBeGreaterThan(0);

    const migrating = await connect();
    const { rows } = await migrating.query<{ pid: number }>('select pg_backend_pid() as pid');
    const pid = rows[0]!.pid;

    // The previous release's cancel, still open: the quote and its event, in one transaction.
    const cancelling = await connect();
    await cancelling.query('begin');
    await cancelling.query(`update "quote_requests" set "status" = 'Canceled', "canceled_at" = now(), "version" = "version" + 1 where "id" = $1`, [old]);
    await insertCanceledEvent(cancelling, old, { type: 'canceled', canceledBy: 'admin', reason: null }, { admin: true });

    await migrating.query('begin');
    // Up to the scan, which does not see the open cancel.
    for (const statement of up.slice(0, firstAlter)) await migrating.query(statement);
    const altering = migrating.query(up[firstAlter]!);
    const observer = await connect();
    const deadline = Date.now() + 2_500;
    let waiting = false;
    while (!waiting && Date.now() < deadline) {
      const { rows: locks } = await observer.query<{ n: number }>(
        `select count(*)::int as n from pg_locks where pid = $1 and not granted`,
        [pid],
      );
      waiting = locks[0]!.n > 0;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(waiting, 'the alter never waited for the open cancel').toBe(true);
    await cancelling.query('commit');
    await altering;
    for (const statement of up.slice(firstAlter + 1)) await migrating.query(statement);
    await migrating.query('commit');

    expect(await closerOf(client, old)).toBe('admin');
  });

  it('down() refuses while a reason is stored, naming the counts, and changes nothing; then it reverts', async () => {
    const client = await reverted();
    await inTransaction(client, await queries('up'));
    const reason = randomUUID();
    madeReasons.push(reason);
    await client.query(
      `insert into "quote_decline_reasons" ("id", "code", "default_name", "position", "created_at", "updated_at")
       values ($1, 'price', 'Price', 10, now(), now())`,
      [reason],
    );
    const quote = await insertQuote(client);
    await client.query(`update "quote_requests" set "decline_reason_id" = $2 where "id" = $1`, [quote, reason]);

    await expect(revert()).rejects.toThrow(/declineReasons: 1, quotesWithReason: 1/);
    expect(await applied(client)).toBe(true);
    await client.query(`update "quote_requests" set "decline_reason_id" = null where "id" = $1`, [quote]);
    await expect(revert()).rejects.toThrow(/declineReasons: 1(?!, quotesWithReason)/);

    await client.query(`delete from "quote_decline_reasons" where "id" = $1`, [reason]);

    // A reason stored while down() starts: down() waits for it before counting, and refuses.
    const late = randomUUID();
    madeReasons.push(late);
    const storing = await connect();
    await storing.query('begin');
    await storing.query(
      `insert into "quote_decline_reasons" ("id", "code", "default_name", "position", "created_at", "updated_at")
       values ($1, 'late', 'Late', 30, now(), now())`,
      [late],
    );
    const reverting = revert();
    const settled = reverting.then(
      () => undefined,
      () => undefined,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    await storing.query('commit');
    await expect(reverting).rejects.toThrow(/declineReasons: 1(?!, quotesWithReason)/);
    await settled;
    expect(await applied(client)).toBe(true);
    await client.query(`delete from "quote_decline_reasons" where "id" = $1`, [late]);

    await revert();
    expect(await applied(client)).toBe(false);
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from information_schema.columns
        where table_name = 'quote_requests' and column_name in ('decline_reason_id', 'canceled_by')`,
    );
    expect(rows[0]).toEqual({ n: 0 });
  });

  it('the repair statement fills a quote the previous release left without a closer by the same rule, and is re-runnable', async () => {
    const client = await reverted();
    await inTransaction(client, await queries('up'));
    // Cancelled by the previous release after the migration: `canceled_by` stays null.
    const byAdmin = await insertQuote(client);
    await insertCanceledEvent(client, byAdmin, { type: 'canceled', canceledBy: 'admin', reason: null }, { admin: true });
    const byCustomer = await insertQuote(client);
    await insertCanceledEvent(client, byCustomer, { type: 'canceled', reason: null }, { customer: true });
    const unknown = await insertQuote(client);
    await insertCanceledEvent(client, unknown, { type: 'canceled' });
    // Already recorded by the new release: the repair does not overwrite it.
    const recorded = await insertQuote(client);
    await client.query(`update "quote_requests" set "canceled_by" = 'customer' where "id" = $1`, [recorded]);
    await insertCanceledEvent(client, recorded, { type: 'canceled', canceledBy: 'admin' }, { admin: true });
    const { rows: before } = await client.query(`select "version", "updated_at" from "quote_requests" where "id" = $1`, [byAdmin]);

    expect((await client.query(CANCELED_BY_REPAIR_SQL)).rowCount).toBe(2);
    expect(await closerOf(client, byAdmin)).toBe('admin');
    expect(await closerOf(client, byCustomer)).toBe('customer');
    expect(await closerOf(client, unknown)).toBeNull();
    expect(await closerOf(client, recorded)).toBe('customer');
    expect((await client.query(`select "version", "updated_at" from "quote_requests" where "id" = $1`, [byAdmin])).rows).toEqual(before);

    expect((await client.query(CANCELED_BY_REPAIR_SQL)).rowCount).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Change requests (T016: data-model §2, §3, §5, §6)
  // -------------------------------------------------------------------------

  function changeMigration(): Migration20261228T154439QuoteRequestsChangeRequests {
    return new Migration20261228T154439QuoteRequestsChangeRequests(db.orm.em.getDriver(), db.orm.config);
  }

  async function revertChangeRequests(): Promise<void> {
    const driver = db.orm.em.getDriver();
    await driver.getConnection().transactional(async (trx) => {
      const subject = changeMigration();
      subject.setTransactionContext(trx);
      await subject.down();
      for (const query of subject.getQueries()) await driver.execute(String(query), [], 'run', trx);
    });
  }

  async function changeRequestsApplied(client: Client): Promise<boolean> {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from information_schema.columns where table_name = 'quote_requests' and column_name = 'change_requested_at'`,
    );
    return rows[0]!.n === 1;
  }

  /** The schema with both migrations applied, whatever the case before left. */
  async function withChangeRequests(): Promise<Client> {
    const client = await connect();
    if (!(await applied(client))) await inTransaction(client, await queries('up'));
    if (!(await changeRequestsApplied(client))) {
      const subject = changeMigration();
      await subject.up();
      await inTransaction(client, subject.getQueries().map((query) => String(query)));
    }
    return client;
  }

  async function insertChangeRequestedEvent(client: Client, quoteRequestId: string): Promise<string> {
    const id = randomUUID();
    await client.query(
      `insert into "quote_request_events" ("id", "quote_request_id", "event_type", "actor_customer_account_id", "payload", "created_at")
       values ($1, $2, 'change-requested', $3, '{"type":"change-requested","changeRequestNumber":1}'::jsonb, now())`,
      [id, quoteRequestId, randomUUID()],
    );
    return id;
  }

  it('down() of the change requests refuses while a quote numbers one or an event records one, and changes nothing', async () => {
    const client = await withChangeRequests();
    const numbered = await insertQuote(client, { status: 'Pending', canceledAt: null });
    await client.query(`update "quote_requests" set "change_request_number" = 1 where "id" = $1`, [numbered]);
    await expect(revertChangeRequests()).rejects.toThrow(/change requests are still stored \(quotesWithChangeRequests: 1\)/);
    expect(await changeRequestsApplied(client)).toBe(true);

    await client.query(`update "quote_requests" set "change_request_number" = 0 where "id" = $1`, [numbered]);
    const event = await insertChangeRequestedEvent(client, numbered);
    await expect(revertChangeRequests()).rejects.toThrow(/changeRequestedEvents: 1/);
    expect(await changeRequestsApplied(client)).toBe(true);
    await client.query(`delete from "quote_request_events" where "id" = $1`, [event]);
  });

  it('down() of the change requests otherwise drops them and leaves an event check, not valid, that still takes superseded and variant-completed', async () => {
    const client = await withChangeRequests();
    const quote = await insertQuote(client, { status: 'Superseded', canceledAt: null });
    await revertChangeRequests();

    expect(await changeRequestsApplied(client)).toBe(false);
    const check = await constraint(client, 'qre_event_type_check');
    expect(check?.convalidated).toBe(false);
    expect(check?.def).toContain(`'superseded'`);
    expect(check?.def).toContain(`'variant-completed'`);
    expect(check?.def).not.toContain('change-requested');
    await client.query(
      `insert into "quote_request_events" ("id", "quote_request_id", "event_type", "payload", "created_at") values ($1, $2, 'superseded', '{}'::jsonb, now())`,
      [randomUUID(), quote],
    );
    await refused(
      client,
      `insert into "quote_request_events" ("id", "quote_request_id", "event_type", "payload", "created_at") values ($1, $2, 'change-requested', '{}'::jsonb, now())`,
      [randomUUID(), quote],
      /qre_event_type_check/,
    );

    // Applied again: the event type is taken, a negative number is not, and the index is partial.
    await withChangeRequests();
    // The check is written as a whole list, so one another migration added must not fall out of it.
    // `derived-quote-created` is projected at read time and never stored.
    const reapplied = await constraint(client, 'qre_event_type_check');
    for (const type of rfqEventTypeSchema.options.filter((option) => option !== 'derived-quote-created')) {
      expect(reapplied?.def, type).toContain(`'${type}'`);
    }
    await insertChangeRequestedEvent(client, quote);
    await client.query(`delete from "quote_request_events" where "quote_request_id" = $1 and "event_type" = 'change-requested'`, [quote]);
    expect((await constraint(client, 'quote_requests_change_request_number_check'))?.convalidated).toBe(false);
    await refused(client, `update "quote_requests" set "change_request_number" = -1 where "id" = $1`, [quote], /quote_requests_change_request_number_check/);
    const { rows: index } = await client.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where indexname = 'quote_requests_being_changed_idx'`,
    );
    expect(index[0]?.indexdef).toMatch(/\(updated_at\) WHERE \(\(change_requested_at IS NOT NULL\) AND \(\(status\)::text = ANY/);
  });

  it('repair statement 2 clears a revised quote, leaves an unanswered request and a closed quote, and is re-runnable', async () => {
    const client = await withChangeRequests();
    const asked = async (status: string, awaiting: boolean): Promise<string> => {
      const id = await insertQuote(client, { status, canceledAt: status === 'Canceled' ? 'now()' : null });
      await client.query(
        `update "quote_requests" set "change_requested_at" = now(), "change_request_number" = 1, "awaiting_customer_revision_acceptance" = $2 where "id" = $1`,
        [id, awaiting],
      );
      return id;
    };
    // Revised by the previous release after the migration: awaiting again, still marked.
    const revised = await asked('Created from admin', true);
    const unanswered = await asked('Pending', false);
    const closed = await asked('Canceled', true);
    const requestedAt = async (id: string) =>
      (await client.query<{ at: Date | null }>(`select "change_requested_at" as at from "quote_requests" where "id" = $1`, [id])).rows[0]!.at;
    const { rows: before } = await client.query(`select "version", "updated_at" from "quote_requests" where "id" = $1`, [revised]);

    expect((await client.query(CHANGE_REQUEST_REPAIR_SQL)).rowCount).toBe(1);
    expect(await requestedAt(revised)).toBeNull();
    expect(await requestedAt(unanswered)).not.toBeNull();
    expect(await requestedAt(closed)).not.toBeNull();
    expect((await client.query(`select "version", "updated_at" from "quote_requests" where "id" = $1`, [revised])).rows).toEqual(before);

    expect((await client.query(CHANGE_REQUEST_REPAIR_SQL)).rowCount).toBe(0);
  });
});
