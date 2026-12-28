import type { EntityManager } from '@mikro-orm/postgresql';
import type {
  OrderReadPort,
  ProjectRecordKind,
  ProjectValueBasis,
  QuoteRequestAmount,
  QuoteRequestReadPort,
} from '@endora-commerce/contracts';
import type { CommandBus } from '@endora-commerce/platform/commands';
import { rethrowIfModuleDisabled, type PlatformLogger, type SettingsReadPort } from '@endora-commerce/platform/kernel';
import { mergeWriteRefusal } from '@endora-commerce/platform/tenancy';
import { computeProjectValue, type ComputedProjectValue, type ValueRecord } from '../domain/computed-value.js';
import { areQuotesNarrowed } from '../domain/quote-visibility-setting.js';
import {
  valueInEffect,
  valueInEffectSql,
  type StoredValue,
  type ValueInEffect,
  type ValueReader,
  type ValueSql,
} from '../domain/value-in-effect.js';
import type { OwnerReadChecks } from './owner-read-permissions.js';
import type { ProjectAccess } from './project-access.js';
import { anyRowExists } from './scheduled-work-probe.js';

/**
 * The stored computed value of a Project, kept fresh
 * (`specs/223-project-value-and-parties/` research R-2, R-4, data-model DM-3).
 *
 * **A counter says a figure may be out of date.** `value_revision` is raised, in
 * plain SQL, by whatever may change the figure (a link, an unlink, a merge, a
 * subscriber — {@link raiseValueRevision}); the sweep stores the figure with the
 * revision it read, so a Project is *due* while the two differ.
 *
 * **One pass**, in the system scope its worker enters, takes batches of
 * {@link VALUE_SWEEP_BATCH}, each selected anew so a fresh change overtakes a
 * running backfill, in this order: due Projects (touched ones first), Projects
 * awaiting Quote Requests while it is present, Projects not checked for an hour.
 * A batch reads its revisions and the database clock in one statement, **then**
 * its links, then its orders and quotes through their owners' ports — all outside
 * the writing transaction — and stores every figure in one statement:
 *
 * - `for no key update skip locked`, in the order of the ids: an editor's lock is
 *   never waited for, and the Project skipped stays due;
 * - only where the stored revision is not newer and the stored read did not begin
 *   later, so of two overlapping passes the one that read later wins, and a change
 *   after the read leaves the Project due;
 * - a merged Project is never written.
 *
 * The write is bookkeeping: a Command with `skipAudit`, which moves neither
 * `version`, `configuration_version` nor `updated_at`, and writes no history.
 *
 * **Failures** (R-4): a batch whose read fails is tried Project by Project. One that
 * still fails is put off for {@link VALUE_RETRY_FAILED_MS} and logged once with its
 * full error; when two or more were tried and every one failed, their owner looks
 * down: they are put off for {@link VALUE_RETRY_OWNER_DOWN_MS} with one log line, and
 * every later batch of the pass whose read fails is put off so without single tries.
 * A batch whose **store** fails is stored Project by Project the same way; the one the
 * database refuses is put off for {@link VALUE_RETRY_FAILED_MS} and logged once, by its
 * error's code and never with the figure ({@link withoutFigures}). A put-off locks as the
 * store does, skipping a row an editor holds: that Project keeps the moment it had and is
 * not taken again in the pass. The pass always goes on to its next batch and step.
 */

export const VALUE_SWEEP_BATCH = 200;
export const VALUE_SWEEP_MAX_BATCHES = 50;
/** A Project whose own read failed is not tried before this. */
export const VALUE_RETRY_FAILED_MS = 15 * 60_000;
/** Projects whose owner looks down are tried again after this. */
export const VALUE_RETRY_OWNER_DOWN_MS = 60_000;
/** A Project not checked for this long is computed again, for changes nobody announces. */
export const VALUE_RECHECK_AFTER_MS = 60 * 60_000;

/**
 * Raise the counter of `projectIds`, inside the caller's transaction, in plain SQL —
 * an entity write would move `updated_at` through its hook. Locks the rows in the
 * order of their ids, as every statement that locks several Projects does.
 */
export async function raiseValueRevision(em: Pick<EntityManager, 'execute'>, projectIds: readonly string[]): Promise<void> {
  if (projectIds.length === 0) return;
  await em.execute(
    `with "held" as (select "id" from "projects" where "id" = any(?::uuid[]) order by "id" for no key update)
     update "projects" p set "value_revision" = p."value_revision" + 1 from "held" where p."id" = "held"."id"`,
    [`{${[...new Set(projectIds)].join(',')}}`],
  );
}

export interface ValueSweepSummary {
  batches: number;
  stored: number;
  skipped: number;
  putOff: number;
}

export interface ProjectValueServiceDeps {
  emFactory: () => EntityManager;
  commandBus: Pick<CommandBus, 'run'>;
  /** `orders`' read port — binding, lazy; `orders` cannot be switched off. */
  orders: Pick<OrderReadPort, 'findByIds'>;
  /** `quote_requests`' read port — asked only while {@link quotesPresent} answers yes. */
  quoteRequests: Pick<QuoteRequestReadPort, 'findByIds' | 'amountsOf'>;
  quotesPresent: () => boolean;
  log: Pick<PlatformLogger, 'info' | 'error'>;
}

interface Head {
  id: string;
  revision: number;
  /** The database clock when the read began, as text: no precision is lost on the way back. */
  readAt: string;
}

interface Computed extends Head {
  value: ComputedProjectValue;
}

type Step = 'due' | 'awaiting' | 'old';

interface PassState {
  ownerDown: boolean;
  /** Not taken again in this pass: skipped, refused by the guard, put off, or (steps 2 and 3) done. */
  readonly settled: Set<string>;
  readonly summary: ValueSweepSummary;
}

const NOT_MERGED = `"merged_into_project_id" is null`;
const NOT_PUT_OFF = `("value_retry_at" is null or "value_retry_at" <= ?)`;

/** What a database error says about itself without quoting a value: PostgreSQL's own fields. */
const DATABASE_ERROR_FIELDS = ['code', 'severity', 'routine', 'schema', 'table', 'column', 'dataType', 'constraint'] as const;

/**
 * A failed store, fit for the log: it must not carry the figure it failed to store (research R-1,
 * *nothing … into a log line*). A PostgreSQL error can quote a parameter in its `detail` (*Failing
 * row contains …*, *Key (…)=(…)*), its `where`, and in its message (*invalid input syntax for type
 * numeric: "…"*), and the driver copies all of them onto the error it throws. So the copy keeps the
 * error's class, the fields above and the stack frames; the message only when it holds neither a
 * digit nor a quote; and neither `detail`, `where`, `hint`, the statement nor its parameters.
 */
export function withoutFigures(error: unknown): Error {
  const source = (error instanceof Error ? error : new Error(String(error))) as Error & Record<string, unknown>;
  const message = /[\d"']/.test(source.message) ? 'the message is withheld: it may quote a stored figure' : source.message;
  const copy = new Error(message) as Error & Record<string, unknown>;
  copy.name = source.name;
  for (const field of DATABASE_ERROR_FIELDS) if (typeof source[field] === 'string') copy[field] = source[field];
  const frames = (source.stack ?? '').split('\n').filter((line) => line.trim().startsWith('at '));
  copy.stack = [`${copy.name}: ${message}`, ...frames].join('\n');
  return copy;
}

function uuids(ids: Iterable<string>): string {
  return `{${[...ids].join(',')}}`;
}

export class ProjectValueService {
  constructor(private readonly deps: ProjectValueServiceDeps) {}

  /** Whether a pass has work — yes or no, asked outside any scope. */
  async hasWork(now: Date = new Date()): Promise<boolean> {
    return anyRowExists(this.deps.emFactory(), [
      { from: `from "projects" where "computed_revision" <> "value_revision" and ${NOT_MERGED} and ${NOT_PUT_OFF}`, params: [now] },
      ...(this.deps.quotesPresent()
        ? [
            {
              from: `from "projects" where "computed_source" = 'quote' and "computed_amount" is null and ${NOT_MERGED} and ${NOT_PUT_OFF}`,
              params: [now],
            },
          ]
        : []),
      {
        from: `from "projects" where ("computed_at" is null or "computed_at" < ?) and ${NOT_MERGED} and ${NOT_PUT_OFF}`,
        params: [new Date(now.getTime() - VALUE_RECHECK_AFTER_MS), now],
      },
    ]);
  }

  /** One pass, in the system scope. `now` is the clock of the selection and of the put-offs. */
  async pass(now: Date = new Date()): Promise<ValueSweepSummary> {
    const state: PassState = { ownerDown: false, settled: new Set(), summary: { batches: 0, stored: 0, skipped: 0, putOff: 0 } };
    while (state.summary.batches < VALUE_SWEEP_MAX_BATCHES) {
      const batch = await this.#nextBatch(now, state);
      if (batch === null) break;
      state.summary.batches += 1;
      if (batch.step !== 'due') for (const id of batch.ids) state.settled.add(id);
      await this.#computeAndStore(batch.ids, now, state);
    }
    return state.summary;
  }

  /** The first step that has Projects left, selected anew. */
  async #nextBatch(now: Date, state: PassState): Promise<{ step: Step; ids: string[] } | null> {
    const em = this.deps.emFactory();
    const settled = uuids(state.settled);
    const select = async (where: string, order: string, params: unknown[]): Promise<string[]> =>
      (
        (await em.execute(
          `select "id" from "projects" where ${where} and ${NOT_MERGED} and ${NOT_PUT_OFF} and not ("id" = any(?::uuid[]))
            order by ${order} limit ${VALUE_SWEEP_BATCH}`,
          [...params, now, settled],
        )) as Array<{ id: string }>
      ).map((row) => row.id);

    const due = await select(`"computed_revision" <> "value_revision"`, `("value_revision" > 1) desc, "id"`, []);
    if (due.length > 0) return { step: 'due', ids: due };
    if (this.deps.quotesPresent()) {
      const awaiting = await select(`"computed_source" = 'quote' and "computed_amount" is null`, `"id"`, []);
      if (awaiting.length > 0) return { step: 'awaiting', ids: awaiting };
    }
    const old = await select(`("computed_at" is null or "computed_at" < ?)`, `"computed_at" nulls first, "id"`, [
      new Date(now.getTime() - VALUE_RECHECK_AFTER_MS),
    ]);
    return old.length > 0 ? { step: 'old', ids: old } : null;
  }

  async #computeAndStore(ids: readonly string[], now: Date, state: PassState): Promise<void> {
    let computed: Computed[];
    try {
      computed = await this.#read(ids);
    } catch (error) {
      rethrowIfModuleDisabled(error);
      computed = await this.#afterFailedBatch(ids, error, now, state);
    }
    if (computed.length === 0) return;
    const { written, failed } = await this.#storeOrSingle(computed, now, state);
    state.summary.stored += written.size;
    for (const row of computed) {
      if (written.has(row.id) || failed.has(row.id)) continue;
      // Locked by an editor, merged meanwhile, or overtaken by a later read: stays as it is, for the next tick.
      state.settled.add(row.id);
      state.summary.skipped += 1;
    }
  }

  /**
   * R-4 for the write: a batch whose store fails — a sum beyond `numeric(18,2)`, a violated
   * constraint, a failing Command — is stored Project by Project, so one figure the database
   * refuses cannot keep the rest of the batch, or the next batches, from being stored.
   */
  async #storeOrSingle(
    computed: readonly Computed[],
    now: Date,
    state: PassState,
  ): Promise<{ written: Set<string>; failed: Set<string> }> {
    const failed = new Set<string>();
    try {
      return { written: await this.#store(computed), failed };
    } catch (error) {
      rethrowIfModuleDisabled(error);
      if (computed.length === 1) {
        await this.#storeFailed(computed[0] as Computed, error, now, state);
        failed.add((computed[0] as Computed).id);
        return { written: new Set(), failed };
      }
    }
    const written = new Set<string>();
    for (const row of computed) {
      try {
        for (const id of await this.#store([row])) written.add(id);
      } catch (single) {
        rethrowIfModuleDisabled(single);
        await this.#storeFailed(row, single, now, state);
        failed.add(row.id);
      }
    }
    return { written, failed };
  }

  async #storeFailed(row: Computed, error: unknown, now: Date, state: PassState): Promise<void> {
    await this.#putOff([row.id], now, VALUE_RETRY_FAILED_MS, state);
    this.deps.log.error(
      { projectId: row.id, retryInMs: VALUE_RETRY_FAILED_MS, err: withoutFigures(error) },
      'projects: storing a computed project value failed; tried again later',
    );
  }

  /** R-4: single tries, unless the owner already looked down in this pass. */
  async #afterFailedBatch(ids: readonly string[], error: unknown, now: Date, state: PassState): Promise<Computed[]> {
    if (state.ownerDown) {
      await this.#putOff(ids, now, VALUE_RETRY_OWNER_DOWN_MS, state);
      this.deps.log.error(
        { projectIds: ids, retryInMs: VALUE_RETRY_OWNER_DOWN_MS, err: error },
        'projects: computing project values failed while their owner looks down; put off',
      );
      return [];
    }
    if (ids.length === 1) {
      await this.#putOff(ids, now, VALUE_RETRY_FAILED_MS, state);
      this.deps.log.error(
        { projectId: ids[0], retryInMs: VALUE_RETRY_FAILED_MS, err: error },
        'projects: computing a project value failed; tried again later',
      );
      return [];
    }
    const computed: Computed[] = [];
    const failed: Array<{ id: string; error: unknown }> = [];
    for (const id of ids) {
      try {
        computed.push(...(await this.#read([id])));
      } catch (single) {
        rethrowIfModuleDisabled(single);
        failed.push({ id, error: single });
      }
    }
    if (failed.length === ids.length) {
      state.ownerDown = true;
      await this.#putOff(ids, now, VALUE_RETRY_OWNER_DOWN_MS, state);
      this.deps.log.error(
        { projectIds: ids, retryInMs: VALUE_RETRY_OWNER_DOWN_MS, err: failed[0]?.error ?? error },
        'projects: computing project values failed for every project of a batch; their owner looks down, put off',
      );
      return [];
    }
    for (const { id, error: single } of failed) {
      await this.#putOff([id], now, VALUE_RETRY_FAILED_MS, state);
      this.deps.log.error(
        { projectId: id, retryInMs: VALUE_RETRY_FAILED_MS, err: single },
        'projects: computing a project value failed; tried again later',
      );
    }
    return computed;
  }

  /**
   * The read of a batch, outside any transaction: the revisions and the clock in one
   * statement, then the links, then the records — one `findByIds` per owner, and one
   * `amountsOf` — and the rule.
   */
  async #read(ids: readonly string[]): Promise<Computed[]> {
    const em = this.deps.emFactory();
    const heads = (
      (await em.execute(
        `with "clock" as (select clock_timestamp() as "read_at")
         select p."id", p."value_revision", "clock"."read_at"::text as "read_at"
           from "projects" p cross join "clock"
          where p."id" = any(?::uuid[]) and p.${NOT_MERGED}`,
        [uuids(ids)],
      )) as Array<{ id: string; value_revision: number; read_at: string }>
    ).map((row): Head => ({ id: row.id, revision: row.value_revision, readAt: row.read_at }));
    if (heads.length === 0) return [];

    const links = (await em.execute(
      `select "project_id", "record_kind", "record_id", "organization_id" from "project_links" where "project_id" = any(?::uuid[])`,
      [uuids(heads.map((head) => head.id))],
    )) as Array<{ project_id: string; record_kind: ProjectRecordKind; record_id: string; organization_id: string }>;

    const orderIds = links.filter((link) => link.record_kind === 'order').map((link) => link.record_id);
    const quoteIds = links.filter((link) => link.record_kind === 'quote_request').map((link) => link.record_id);
    const quotesPresent = this.deps.quotesPresent();
    const [orders, quotes, amounts] = await Promise.all([
      orderIds.length > 0 ? this.deps.orders.findByIds(orderIds) : Promise.resolve([]),
      quotesPresent && quoteIds.length > 0 ? this.deps.quoteRequests.findByIds(quoteIds) : Promise.resolve([]),
      quotesPresent && quoteIds.length > 0 ? this.deps.quoteRequests.amountsOf(quoteIds) : Promise.resolve(new Map()),
    ]);
    const orderById = new Map(orders.map((order) => [order.id, order]));
    const quoteById = new Map(quotes.map((quote) => [quote.id, quote]));

    const byProject = new Map<string, ValueRecord[]>();
    const organizations = new Map<string, Set<string>>();
    for (const link of links) {
      const records = byProject.get(link.project_id) ?? [];
      byProject.set(link.project_id, records);
      const seen = organizations.get(link.project_id) ?? new Set<string>();
      organizations.set(link.project_id, seen);
      seen.add(link.organization_id);
      if (link.record_kind === 'order') {
        const order = orderById.get(link.record_id);
        // A record its owner no longer answers does not count.
        if (!order) continue;
        seen.add(order.organizationId);
        records.push({
          kind: 'order',
          id: order.id,
          number: order.businessId,
          organizationId: order.organizationId,
          linkOrganizationId: link.organization_id,
          status: order.status,
          subtotal: order.subtotal,
          currency: order.currency,
          placedAt: new Date(order.placedAt),
        });
      } else if (link.record_kind === 'quote_request') {
        if (!quotesPresent) {
          records.push({ kind: 'quote_request_unavailable', id: link.record_id });
          continue;
        }
        const quote = quoteById.get(link.record_id);
        if (!quote) continue;
        seen.add(quote.organizationId);
        records.push({
          kind: 'quote_request',
          id: quote.id,
          number: quote.businessId,
          organizationId: quote.organizationId,
          linkOrganizationId: link.organization_id,
          status: quote.status,
          createdAt: new Date(quote.createdAt),
          amount: amounts.get(quote.id) ?? null,
        });
      }
    }

    return heads.map((head) => {
      const merging = [...(organizations.get(head.id) ?? [])].filter((id) => mergeWriteRefusal('organization', id) !== null);
      return { ...head, value: computeProjectValue({ records: byProject.get(head.id) ?? [], mergingOrganizationIds: merging }) };
    });
  }

  /** Every figure of a batch in one statement, as one bookkeeping Command. Answers the ids it wrote. */
  async #store(rows: readonly Computed[]): Promise<Set<string>> {
    const values = rows.map(() => '(?::uuid, ?::int, ?::timestamptz, ?::numeric, ?::char(3), ?::text, ?::text, ?::uuid)').join(', ');
    const params = rows.flatMap((row) => [
      row.id,
      row.revision,
      row.readAt,
      row.value.amount,
      row.value.currency,
      row.value.source,
      row.value.agreement,
      row.value.quoteRequestId,
    ]);
    const ordered = [...rows].map((row) => row.id).sort();
    const written = await this.deps.commandBus.run<string[]>({
      action: 'projects.project.value_computed',
      objectType: 'project',
      objectId: ordered[0] as string,
      run: async ({ em }) => {
        const stored = (await (em as EntityManager).execute(
          `with "held" as (
             select "id" from "projects" where "id" = any(?::uuid[]) order by "id" for no key update skip locked
           ), "r" ("id", "revision", "read_at", "amount", "currency", "source", "agreement", "quote_request_id") as (values ${values})
           update "projects" p set
             "computed_amount" = "r"."amount", "computed_currency" = "r"."currency", "computed_source" = "r"."source",
             "computed_agreement" = "r"."agreement", "computed_quote_request_id" = "r"."quote_request_id",
             "computed_revision" = "r"."revision", "computed_at" = "r"."read_at", "value_retry_at" = null
             from "held" join "r" on "r"."id" = "held"."id"
            where p."id" = "held"."id" and p.${NOT_MERGED}
              and p."computed_revision" <= "r"."revision"
              and (p."computed_at" is null or p."computed_at" <= "r"."read_at")
           returning p."id"`,
          [uuids(ordered), ...params],
        )) as Array<{ id: string }>;
        // Bookkeeping of a figure no person entered: no audit row, no history (FR-016).
        return { result: stored.map((row) => row.id), skipAudit: true };
      },
    });
    return new Set(written);
  }

  /**
   * Bookkeeping of the sweep, a moment before which a failing project is not tried — no business
   * state, no audit (research R-4). Locks as {@link #store} does, in the order of the ids and
   * skipping what another transaction holds, so it neither waits for an editor nor deadlocks with
   * another pass. A skipped row keeps the moment it had; every id is still settled for the pass.
   */
  async #putOff(ids: readonly string[], now: Date, delayMs: number, state: PassState): Promise<void> {
    const putOff = (await this.deps.emFactory().execute(
      `with "held" as (
         select "id" from "projects" where "id" = any(?::uuid[]) and ${NOT_MERGED} order by "id" for no key update skip locked
       )
       update "projects" p set "value_retry_at" = ? from "held" where p."id" = "held"."id"
       returning p."id"`,
      [uuids([...ids].sort()), new Date(now.getTime() + delayMs)],
    )) as Array<{ id: string }>;
    for (const id of ids) state.settled.add(id);
    state.summary.putOff += putOff.length;
    state.summary.skipped += ids.length - putOff.length;
  }
}

// --- The value in effect, read (research R-1) -----------------------------------------

/** Quotes asked of their owner in one call, at most (research R-1: in chunks of 1 000). */
export const VALUE_QUOTE_CHECK_CHUNK = 1000;

/**
 * Who reads, for the value in effect, gathered once per request — or `null` while automatic
 * values are off, for whom nothing more is read.
 */
export interface ValueReadContext {
  readonly reader: Omit<ValueReader, 'permittedQuoteIds'>;
  /**
   * Whether the quote a stored figure comes from is asked of `quote_requests` in the reader's
   * scope (research R-1, *Who is checked*): a reader of limited reach always; one of full reach
   * while `quote_requests.visibility` is `own`; the system never.
   */
  readonly checksQuotes: boolean;
  /** One request asks about a quote once: quote id → answered to the reader, for its link's Organization. */
  readonly verdicts: Map<string, boolean>;
}

/** A quote a stored figure comes from, beside the Organization its link names (`null`: no longer linked). */
export interface QuoteCandidate {
  quoteId: string;
  linkOrganizationId: string | null;
}

/** The stored computed columns of one Project, with the link of the quote its figure comes from. */
export interface StoredComputed extends Omit<StoredValue, 'manualAmount' | 'manualCurrency'> {
  linkOrganizationId: string | null;
}

export interface ProjectValueReadsDeps {
  emFactory: () => EntityManager;
  automaticValues: () => Promise<boolean>;
  access: Pick<ProjectAccess, 'currentViewer'>;
  mayRead: Pick<OwnerReadChecks, 'orders' | 'quoteRequests'>;
  quotesPresent: () => boolean;
  /** `orders`' read port — the live figure of a Project's screen. */
  orders: Pick<OrderReadPort, 'findByIds'>;
  /** `quote_requests`' read port, asked in the reader's own scope — and, for the live figure, once more in the system scope. */
  quoteRequests: Pick<QuoteRequestReadPort, 'findByIds' | 'amountsOf'>;
  settings: Pick<SettingsReadPort, 'get'>;
  /**
   * The platform's `withSystemScope`. It wraps **only** the second read of the live figure —
   * the ports' `findByIds` and `amountsOf` — never a check, the rule or the verdict: inside
   * it the actor is the system, whom every check answers yes.
   */
  systemScope: <T>(reason: string, fn: () => Promise<T>) => Promise<T>;
}

/**
 * The live figure of one Project for its screen (research R-1, *The project's own screen*):
 * the rule over every linked record that counts, and whether it may be answered to the reader.
 */
export interface LiveValue {
  /** The rule's figure; `null` when it was not computed (quotes decide and the reader may not read them). */
  figure: ComputedProjectValue | null;
  /** Step 4: the figure is complete and comes only from records the reader was answered, of a kind they may read. */
  available: boolean;
  /** The records the reader's own reads answered, as `kind:id`. */
  answered: ReadonlySet<string>;
}

/** The fixed reason of the second read — it names no record (research R-1). */
export const LIVE_VALUE_SYSTEM_READ_REASON = 'projects: linked records not answered to the reader, for the value only (223 R-1)';

type LinkedRecord = { record_kind: ProjectRecordKind; record_id: string; organization_id: string };

/** The computed columns, over `projects p` and the link `l` of the quote the figure comes from. */
export const STORED_COMPUTED_COLUMNS = `p."id", p."computed_amount"::text as "computed_amount", p."computed_currency",
  p."computed_source", p."computed_agreement", p."computed_quote_request_id", p."value_revision", p."computed_revision",
  (p."merged_into_project_id" is not null) as "merged", l."organization_id" as "link_organization_id"`;

/** The link of the quote a stored figure comes from — at most one, a record being linked once. */
export const COMPUTED_QUOTE_LINK_JOIN = ` left join "project_links" l on l."project_id" = p."id"
  and l."record_kind" = 'quote_request' and l."record_id" = p."computed_quote_request_id"`;

interface StoredComputedRow {
  id: string;
  computed_amount: string | null;
  computed_currency: string | null;
  computed_source: 'orders' | 'quote' | null;
  computed_agreement: 'agreed' | 'partial' | 'none' | null;
  computed_quote_request_id: string | null;
  value_revision: number;
  computed_revision: number;
  merged: boolean;
  link_organization_id: string | null;
}

/**
 * The check on read of the value in effect (research R-1), for every path that answers an
 * amount: the summaries (list, search, panels, analytics' top open, `projectReadPort`), the sort
 * by value and the money figures of analytics. It runs entirely in the reader's scope: the
 * permission checks, the setting and the question to `quote_requests`, whose read port applies
 * the tenant filter and the visibility rule, so a quote out of reach and a hidden one are both
 * absent from its answer. Projects asks only **whether** the visibility rule is on; which quotes
 * it hides is always the port's answer. A setting that cannot be read fails the request.
 */
export class ProjectValueReads {
  constructor(private readonly deps: ProjectValueReadsDeps) {}

  /** `null` while automatic values are off: nothing else is read, every answer is today's. */
  async context(): Promise<ValueReadContext | null> {
    if (!(await this.deps.automaticValues())) return null;
    const viewer = await this.deps.access.currentViewer();
    const quotesPresent = this.deps.quotesPresent();
    const [mayReadOrders, mayReadQuotes] = await Promise.all([
      this.deps.mayRead.orders(),
      quotesPresent ? this.deps.mayRead.quoteRequests() : Promise.resolve(false),
    ]);
    const system = viewer.adminUserId === null;
    const limitedReach = !viewer.reach.all;
    // Not asked of a reader who cannot be given a quote's figure anyway, nor of the system.
    const checksQuotes = !system && mayReadQuotes && (limitedReach || (await areQuotesNarrowed(this.deps.settings)));
    return {
      reader: { automaticValues: true, mayReadOrders, mayReadQuotes, limitedReach },
      checksQuotes,
      verdicts: new Map(),
    };
  }

  /** The reader with the quotes of `candidates` it may be given a figure from — asking only those not asked yet. */
  async readerFor(context: ValueReadContext, candidates: readonly QuoteCandidate[]): Promise<ValueReader> {
    if (!context.checksQuotes) return { ...context.reader, permittedQuoteIds: null };
    const unknown = [...new Map(candidates.filter((c) => !context.verdicts.has(c.quoteId)).map((c) => [c.quoteId, c])).values()];
    for (let start = 0; start < unknown.length; start += VALUE_QUOTE_CHECK_CHUNK) {
      const chunk = unknown.slice(start, start + VALUE_QUOTE_CHECK_CHUNK);
      const answered = new Map((await this.deps.quoteRequests.findByIds(chunk.map((c) => c.quoteId))).map((q) => [q.id, q]));
      for (const candidate of chunk) {
        const quote = answered.get(candidate.quoteId);
        // One whose Organization differs from its link's is dropped too, as is one no longer linked.
        context.verdicts.set(candidate.quoteId, quote !== undefined && quote.organizationId === candidate.linkOrganizationId);
      }
    }
    const permitted = new Set<string>();
    for (const candidate of candidates) if (context.verdicts.get(candidate.quoteId) === true) permitted.add(candidate.quoteId);
    return { ...context.reader, permittedQuoteIds: permitted };
  }

  /**
   * The quotes the stored figures of the Projects a condition over `projects p` selects come
   * from — for a sort by value or a money figure, which must check every row it orders or sums.
   * Read only for a reader who is checked. `where` is the condition, without `where`.
   */
  async quoteCandidates(context: ValueReadContext, where: string, params: readonly unknown[]): Promise<QuoteCandidate[]> {
    if (!context.checksQuotes) return [];
    const rows = (await this.deps.emFactory().execute(
      `select p."computed_quote_request_id" as "quote_id", l."organization_id" as "link_organization_id"
         from "projects" p${COMPUTED_QUOTE_LINK_JOIN}
        where (${where}) and p."computed_source" = 'quote' and p."computed_quote_request_id" is not null`,
      [...params],
    )) as Array<{ quote_id: string; link_organization_id: string | null }>;
    return rows.map((row) => ({ quoteId: row.quote_id, linkOrganizationId: row.link_organization_id }));
  }

  /** The SQL twin for a statement over every row a condition selects: its candidates read and checked first. */
  async sqlFor(context: ValueReadContext | null, where: string, params: readonly unknown[]): Promise<ValueSql> {
    if (context === null) return valueInEffectSql(OFF_READER);
    return valueInEffectSql(await this.readerFor(context, await this.quoteCandidates(context, where, params)));
  }

  /**
   * The value in effect of Projects a read path already selected through `ProjectAccess`, by
   * their ids: their computed columns in one statement, the quotes they come from checked, and
   * the pure rule. `manual` is each row's manual value, as the path read it.
   */
  async ofRows(
    context: ValueReadContext,
    rows: ReadonlyArray<{ id: string; manualAmount: string | null; manualCurrency: string | null }>,
  ): Promise<Map<string, ValueInEffect>> {
    const stored = await this.storedOf(rows.map((row) => row.id));
    const candidates = [...stored.values()]
      .filter((row) => row.computedSource === 'quote' && row.computedQuoteRequestId !== null)
      .map((row) => ({ quoteId: row.computedQuoteRequestId as string, linkOrganizationId: row.linkOrganizationId }));
    const reader = await this.readerFor(context, candidates);
    const answers = new Map<string, ValueInEffect>();
    for (const row of rows) {
      const columns = stored.get(row.id);
      if (!columns) continue;
      answers.set(row.id, valueInEffect({ ...columns, manualAmount: row.manualAmount, manualCurrency: row.manualCurrency }, reader));
    }
    return answers;
  }

  /**
   * The live figure of a Project a read path let through, in the four steps of research R-1:
   *
   * 1. orders, in the reader's scope;
   * 2. quotes, only if no order counts and a quote is linked — and only for a reader who may
   *    read quotes while Quote Requests is present, else the value is unavailable unread;
   * 3. once more, per kind and in the system scope, the records the owner did not answer:
   *    orders for a reader of limited reach, quotes for a reader who is checked. Only if
   *    something was not answered; what comes back goes into the rule and nowhere else;
   * 4. the verdict: unavailable if a record the figure comes from was answered only in step 3,
   *    or the reader may not read its kind.
   *
   * A figure that is available and differs from the stored one marks the Project due — once,
   * while it is not due already; never because of a record the reader was not answered.
   */
  async live(context: ValueReadContext, projectId: string): Promise<LiveValue> {
    const links = (await this.deps.emFactory().execute(
      `select "record_kind", "record_id", "organization_id" from "project_links" where "project_id" = ?`,
      [projectId],
    )) as LinkedRecord[];
    const answered = new Set<string>();
    const secondRead = new Set<string>();
    const organizations = new Set(links.map((link) => link.organization_id));
    const orderLinks = links.filter((link) => link.record_kind === 'order');
    const quoteLinks = links.filter((link) => link.record_kind === 'quote_request');

    const orderRecords: ValueRecord[] = [];
    if (orderLinks.length > 0) {
      const found = new Map((await this.deps.orders.findByIds(orderLinks.map((l) => l.record_id))).map((o) => [o.id, o]));
      for (const id of found.keys()) answered.add(`order:${id}`);
      const missing = orderLinks.map((l) => l.record_id).filter((id) => !found.has(id));
      if (missing.length > 0 && context.reader.limitedReach) {
        const more = await this.deps.systemScope(LIVE_VALUE_SYSTEM_READ_REASON, () => this.deps.orders.findByIds(missing));
        for (const order of more) {
          found.set(order.id, order);
          secondRead.add(`order:${order.id}`);
        }
      }
      for (const link of orderLinks) {
        const order = found.get(link.record_id);
        // A record its owner answers to nobody is gone and does not count.
        if (!order) continue;
        organizations.add(order.organizationId);
        orderRecords.push({
          kind: 'order',
          id: order.id,
          number: order.businessId,
          organizationId: order.organizationId,
          linkOrganizationId: link.organization_id,
          status: order.status,
          subtotal: order.subtotal,
          currency: order.currency,
          placedAt: new Date(order.placedAt),
        });
      }
    }

    const merging = (): string[] => [...organizations].filter((id) => mergeWriteRefusal('organization', id) !== null);
    let figure: ComputedProjectValue | null = computeProjectValue({ records: orderRecords, mergingOrganizationIds: merging() });
    if (figure.source !== 'orders' && quoteLinks.length > 0) {
      if (!this.deps.quotesPresent()) {
        // Awaiting Quote Requests: the rule answers a quote without an amount, unavailable to everybody.
        figure = computeProjectValue({
          records: [...orderRecords, ...quoteLinks.map((l): ValueRecord => ({ kind: 'quote_request_unavailable', id: l.record_id }))],
          mergingOrganizationIds: merging(),
        });
      } else if (!context.reader.mayReadQuotes) {
        figure = null;
      } else {
        const ids = quoteLinks.map((l) => l.record_id);
        const quotes = new Map((await this.deps.quoteRequests.findByIds(ids)).map((q) => [q.id, q]));
        const amounts = quotes.size > 0 ? await this.deps.quoteRequests.amountsOf([...quotes.keys()]) : new Map<string, QuoteRequestAmount>();
        for (const id of quotes.keys()) answered.add(`quote_request:${id}`);
        const missing = ids.filter((id) => !quotes.has(id));
        if (missing.length > 0 && context.checksQuotes) {
          const [more, moreAmounts] = await this.deps.systemScope(LIVE_VALUE_SYSTEM_READ_REASON, async () => {
            const read = await this.deps.quoteRequests.findByIds(missing);
            return [read, read.length > 0 ? await this.deps.quoteRequests.amountsOf(read.map((q) => q.id)) : new Map<string, QuoteRequestAmount>()] as const;
          });
          for (const quote of more) {
            quotes.set(quote.id, quote);
            secondRead.add(`quote_request:${quote.id}`);
            const amount = moreAmounts.get(quote.id);
            if (amount) amounts.set(quote.id, amount);
          }
        }
        const quoteRecords: ValueRecord[] = [];
        for (const link of quoteLinks) {
          const quote = quotes.get(link.record_id);
          if (!quote) continue;
          organizations.add(quote.organizationId);
          quoteRecords.push({
            kind: 'quote_request',
            id: quote.id,
            number: quote.businessId,
            organizationId: quote.organizationId,
            linkOrganizationId: link.organization_id,
            status: quote.status,
            createdAt: new Date(quote.createdAt),
            amount: amounts.get(quote.id) ?? null,
          });
        }
        figure = computeProjectValue({ records: [...orderRecords, ...quoteRecords], mergingOrganizationIds: merging() });
      }
    }

    const available = verdict(figure, secondRead, context.reader);
    if (available && figure !== null) await this.#markIfDifferent(projectId, figure);
    return { figure, available, answered };
  }

  /** A figure the reader may be given that differs from the stored one makes the Project due, once. */
  async #markIfDifferent(projectId: string, figure: ComputedProjectValue): Promise<void> {
    const stored = (await this.storedOf([projectId])).get(projectId);
    if (!stored || stored.merged) return;
    const same =
      stored.computedSource === figure.source &&
      stored.computedAmount === figure.amount &&
      stored.computedCurrency === figure.currency &&
      stored.computedAgreement === figure.agreement &&
      stored.computedQuoteRequestId === figure.quoteRequestId;
    if (same) return;
    // command-coverage-ignore: bookkeeping in plain SQL, as every raise of the counter (research R-2) — no business state, no audit.
    await this.deps.emFactory().execute(
      `update "projects" set "value_revision" = "value_revision" + 1
        where "id" = ? and "value_revision" = "computed_revision" and "merged_into_project_id" is null`,
      [projectId],
    );
  }

  /** The computed columns of Projects a read path handed over, by id. */
  async storedOf(ids: readonly string[]): Promise<Map<string, StoredComputed>> {
    if (ids.length === 0) return new Map();
    const rows = (await this.deps.emFactory().execute(
      `select ${STORED_COMPUTED_COLUMNS} from "projects" p${COMPUTED_QUOTE_LINK_JOIN} where p."id" = any(?::uuid[])`,
      [uuids(ids)],
    )) as StoredComputedRow[];
    return new Map(
      rows.map((row) => [
        row.id,
        {
          computedAmount: row.computed_amount,
          computedCurrency: row.computed_currency,
          computedSource: row.computed_source,
          computedAgreement: row.computed_agreement,
          computedQuoteRequestId: row.computed_quote_request_id,
          valueRevision: Number(row.value_revision),
          computedRevision: Number(row.computed_revision),
          merged: row.merged,
          linkOrganizationId: row.link_organization_id,
        },
      ]),
    );
  }
}

/**
 * Step 4 of research R-1: the figure may be answered only if it is complete — every record it
 * comes from answered to the reader in their own scope — and of a kind they may read.
 */
function verdict(figure: ComputedProjectValue | null, secondRead: ReadonlySet<string>, reader: ValueReadContext['reader']): boolean {
  if (figure === null) return false;
  if (figure.source === null) return true;
  if (figure.source === 'quote' && (figure.amount === null || figure.quoteRequestId === null)) return false;
  const from = figure.source === 'orders' ? figure.counted.map((record) => `order:${record.recordId}`) : [`quote_request:${figure.quoteRequestId}`];
  if (from.some((key) => secondRead.has(key))) return false;
  return figure.source === 'orders' ? reader.mayReadOrders : reader.mayReadQuotes;
}

/** The reader while automatic values are off: the rule answers the manual value. */
const OFF_READER: ValueReader = {
  automaticValues: false,
  mayReadOrders: false,
  mayReadQuotes: false,
  limitedReach: false,
  permittedQuoteIds: null,
};

/** What a summary says of its value while automatic values are on (admin-api.md §3). */
export function valueBasisOf(value: ValueInEffect): ProjectValueBasis {
  return {
    origin: 'computed',
    source: value.source,
    agreement: value.agreement,
    unavailable: value.state === 'unavailable',
  };
}
