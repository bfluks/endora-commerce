import type { EntityManager } from '@mikro-orm/postgresql';
import type { OrderReadPort, ProjectRecordKind, QuoteRequestReadPort } from '@endora-commerce/contracts';
import type { CommandBus } from '@endora-commerce/platform/commands';
import { rethrowIfModuleDisabled, type PlatformLogger } from '@endora-commerce/platform/kernel';
import { mergeWriteRefusal } from '@endora-commerce/platform/tenancy';
import { computeProjectValue, type ComputedProjectValue, type ValueRecord } from '../domain/computed-value.js';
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
 * error's code and never with the figure ({@link withoutFigures}). The pass always goes
 * on to its next batch and step.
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

  async #putOff(ids: readonly string[], now: Date, delayMs: number, state: PassState): Promise<void> {
    // Bookkeeping of the sweep, a moment before which a failing project is not tried — no business state, no audit (research R-4).
    await this.deps.emFactory().execute(
      `update "projects" set "value_retry_at" = ? where "id" = any(?::uuid[]) and ${NOT_MERGED}`,
      [new Date(now.getTime() + delayMs), uuids(ids)],
    );
    for (const id of ids) state.settled.add(id);
    state.summary.putOff += ids.length;
  }
}
