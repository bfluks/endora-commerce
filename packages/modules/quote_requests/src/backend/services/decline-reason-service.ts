import { randomUUID } from 'node:crypto';
import { LockMode, type EntityManager } from '@mikro-orm/postgresql';
import {
  ERROR_CODES,
  isUuidShape,
  slugify,
  type CreateQuoteDeclineReason,
  type QuoteDeclineReason as QuoteDeclineReasonDto,
  type QuoteDeclineReasonRef,
  type UpdateQuoteDeclineReason,
} from '@endora-commerce/contracts';
import type { CommandBus } from '@endora-commerce/platform/commands';
import { HttpError } from '@endora-commerce/platform/http';
import { QuoteDeclineReason } from '../entities/quote-decline-reason.entity.js';
import { lockDeclineReasonList } from './decline-reason-check.js';

/**
 * The list of decline reasons (`specs/225-quote-decline-reasons/` FR-001 – FR-005, research R-02).
 *
 * It copies the **behaviour** of the projects module's loss reasons, not their code — a module never
 * imports another's internals:
 *
 * - the **code** is derived from the default name when a reason is added (`slugify`, `_`, a numeric
 *   suffix past the codes already held) and never changes (FR-003);
 * - no two reasons share a **default name**, whatever its case and whether one is archived
 *   (`409 RFQ_DECLINE_REASON_NAME_TAKEN`; the unique index on `lower(default_name)` backs it);
 * - **archived** reasons stay on the quotes that name them and are no longer offered;
 * - **archive and restore** write nothing, and record nothing, when nothing changes;
 * - **delete** is refused while a quote names the reason (`409 RFQ_DECLINE_REASON_IN_USE`), checked
 *   again inside the Command;
 * - **position** is the last one plus 10: the order of adding (FR-005).
 *
 * Every write is one Command (Principle XIII), action `quote_request.decline_reason.<verb>`, object
 * `quote_decline_reason`, and **every** write takes the list's advisory lock exclusively before it
 * reads anything (`decline-reason-check.ts`), so a decline judged under the shared lock sees the
 * list before or after it, never halfway. The audit state is what an operator configured — code,
 * names, archived, position — which `specs/conventions/audit-state.md` §5 allows for platform-wide
 * configuration.
 *
 * **In use** is asked past the tenant filter and the visibility setting: raw SQL, which neither
 * reaches. A reason named only by quotes the list manager may not see is still in use, and the
 * foreign key would refuse the delete anyway — as a 500 (research R-03). The refusal names no quote
 * and no number (R-15).
 *
 * The list ships empty (FR-004) and is platform-wide: no Organization reach applies to it.
 */

/** Room for a `_NN` suffix under the 64 characters of the code's check. */
const CODE_BASE_MAX = 60;

export interface DeclineReasonServiceDeps {
  readonly emFactory: () => EntityManager;
  readonly commandBus: Pick<CommandBus, 'run'>;
}

function notFound(): HttpError {
  return new HttpError(404, ERROR_CODES.RFQ_DECLINE_REASON_NOT_FOUND, 'No such decline reason.');
}

function nameTaken(): HttpError {
  return new HttpError(409, ERROR_CODES.RFQ_DECLINE_REASON_NAME_TAKEN, 'Another decline reason already has this name.');
}

function inUse(): HttpError {
  return new HttpError(
    409,
    ERROR_CODES.RFQ_DECLINE_REASON_IN_USE,
    'Quotes use this decline reason, so it cannot be deleted. Archive it instead.',
  );
}

/** The audit snapshot of a reason: what an operator configured. */
function snapshot(row: QuoteDeclineReason): Record<string, unknown> {
  return {
    code: row.code,
    defaultName: row.defaultName,
    name: row.name,
    archived: row.archivedAt != null,
    position: row.position,
  };
}

/**
 * A reason's name in `language`: its own name in that language, or in a variant of it, else the
 * default name — never a third language (customer-api.md §1: "names in the response language, else
 * the default name").
 */
export function declineReasonName(
  reason: { readonly defaultName: string; readonly name: Readonly<Record<string, string>> | null },
  language: string | null | undefined,
): string {
  const names = reason.name ?? {};
  if (language) {
    const exact = names[language];
    if (exact) return exact;
    const primary = language.split('-', 1)[0]!.toLowerCase();
    for (const [key, value] of Object.entries(names)) {
      const lowered = key.toLowerCase();
      if (value && (lowered === primary || lowered.startsWith(`${primary}-`))) return value;
    }
  }
  return reason.defaultName;
}

export class DeclineReasonService {
  constructor(private readonly deps: DeclineReasonServiceDeps) {}

  /** The admin list, in the order of adding; `activeOnly` leaves the archived ones out. */
  async list(language: string, options: { activeOnly?: boolean } = {}): Promise<QuoteDeclineReasonDto[]> {
    const rows = await this.deps
      .emFactory()
      .find(QuoteDeclineReason, options.activeOnly ? { archivedAt: null } : {}, { orderBy: { position: 'asc', id: 'asc' } });
    return rows.map((row) => this.#present(row, language));
  }

  /** What a customer is offered (customer-api.md §1): the active reasons, by code and name. */
  async listForCustomer(language: string): Promise<QuoteDeclineReasonRef[]> {
    return (await this.list(language, { activeOnly: true })).map((reason) => ({ code: reason.code, name: reason.label }));
  }

  async get(id: string, language: string): Promise<QuoteDeclineReasonDto> {
    const row = await this.#find(this.deps.emFactory(), id);
    if (!row) throw notFound();
    return this.#present(row, language);
  }

  /** Adds a reason, last in order, with a code derived from its default name. */
  async create(body: CreateQuoteDeclineReason, language: string): Promise<QuoteDeclineReasonDto> {
    const id = randomUUID();
    await this.deps.commandBus.run({
      action: 'quote_request.decline_reason.create',
      objectType: 'quote_decline_reason',
      objectId: id,
      run: async ({ em: tx }) => {
        const em = tx as EntityManager;
        await lockDeclineReasonList(em, 'exclusive');
        await this.#assertNameFree(em, body.defaultName, null);
        const code = await this.#freeCode(em, body.defaultName);
        const [{ next }] = await em.execute<[{ next: number | string }]>(
          `select coalesce(max("position"), 0) + 10 as "next" from "quote_decline_reasons"`,
        );
        const row = em.create(QuoteDeclineReason, {
          id,
          code,
          defaultName: body.defaultName,
          name: body.name ?? {},
          position: Number(next),
        });
        await em.flush();
        return { result: null, before: null, after: snapshot(row) };
      },
    });
    return this.get(id, language);
  }

  /** Renames a reason; `name` replaces the names per language. The code never changes. */
  async update(id: string, patch: UpdateQuoteDeclineReason, language: string): Promise<QuoteDeclineReasonDto> {
    if (!(await this.#find(this.deps.emFactory(), id))) throw notFound();
    await this.deps.commandBus.run({
      action: 'quote_request.decline_reason.update',
      objectType: 'quote_decline_reason',
      objectId: id,
      run: async ({ em: tx }) => {
        const em = tx as EntityManager;
        await lockDeclineReasonList(em, 'exclusive');
        if (patch.defaultName !== undefined) await this.#assertNameFree(em, patch.defaultName, id);
        const row = await this.#find(em, id, true);
        if (!row) throw notFound();
        const before = snapshot(row);
        if (patch.name !== undefined) row.name = patch.name;
        if (patch.defaultName !== undefined) row.defaultName = patch.defaultName;
        row.updatedAt = new Date();
        await em.flush();
        return { result: null, before, after: snapshot(row) };
      },
    });
    return this.get(id, language);
  }

  /** No longer offered; it stays on the quotes that name it. */
  archive(id: string, language: string): Promise<QuoteDeclineReasonDto> {
    return this.#setArchived(id, true, language);
  }

  restore(id: string, language: string): Promise<QuoteDeclineReasonDto> {
    return this.#setArchived(id, false, language);
  }

  /** Deletes a reason no quote names; `409 RFQ_DECLINE_REASON_IN_USE` otherwise. */
  async delete(id: string): Promise<void> {
    const em = this.deps.emFactory();
    if (!(await this.#find(em, id))) throw notFound();
    if (await this.#inUse(em, id)) throw inUse();
    await this.deps.commandBus.run({
      action: 'quote_request.decline_reason.delete',
      objectType: 'quote_decline_reason',
      objectId: id,
      run: async ({ em: tx }) => {
        const scoped = tx as EntityManager;
        // A decline naming this reason holds the list's lock shared until it commits.
        await lockDeclineReasonList(scoped, 'exclusive');
        const row = await this.#find(scoped, id, true);
        if (!row) throw notFound();
        // Again, under the lock: a decline may have named it since.
        if (await this.#inUse(scoped, id)) throw inUse();
        const before = snapshot(row);
        scoped.remove(row);
        await scoped.flush();
        return { result: null, before, after: null };
      },
    });
  }

  async #setArchived(id: string, archived: boolean, language: string): Promise<QuoteDeclineReasonDto> {
    if (!(await this.#find(this.deps.emFactory(), id))) throw notFound();
    await this.deps.commandBus.run({
      action: `quote_request.decline_reason.${archived ? 'archive' : 'restore'}`,
      objectType: 'quote_decline_reason',
      objectId: id,
      run: async ({ em: tx }) => {
        const em = tx as EntityManager;
        await lockDeclineReasonList(em, 'exclusive');
        const row = await this.#find(em, id, true);
        if (!row) throw notFound();
        const wasArchived = row.archivedAt != null;
        if (wasArchived === archived) return { result: null, skipAudit: true };
        row.archivedAt = archived ? new Date() : null;
        row.updatedAt = new Date();
        await em.flush();
        return { result: null, before: { archived: wasArchived }, after: { archived } };
      },
    });
    return this.get(id, language);
  }

  /**
   * Whether any quote names the reason — **every** quote: raw SQL, past the tenant filter and the
   * visibility setting, so a reason used only where the caller may not look is still in use.
   */
  async #inUse(em: EntityManager, id: string): Promise<boolean> {
    const [row] = await em.execute<Array<{ used: boolean }>>(
      `select exists (select 1 from "quote_requests" where "decline_reason_id" = ?) as "used"`,
      [id],
    );
    return row?.used === true;
  }

  async #find(em: EntityManager, id: string, lock = false): Promise<QuoteDeclineReason | null> {
    if (!isUuidShape(id)) return null;
    return em.findOne(QuoteDeclineReason, { id }, { refresh: true, ...(lock ? { lockMode: LockMode.PESSIMISTIC_WRITE } : {}) });
  }

  /** 409 when another reason has `defaultName`, whatever its case, archived or not. */
  async #assertNameFree(em: EntityManager, defaultName: string, exceptId: string | null): Promise<void> {
    const rows = await em.execute<unknown[]>(
      `select 1 from "quote_decline_reasons" where lower("default_name") = lower(?) ${exceptId ? 'and "id" <> ?' : ''} limit 1`,
      exceptId ? [defaultName.trim(), exceptId] : [defaultName.trim()],
    );
    if (rows.length > 0) throw nameTaken();
  }

  /** The default name's slug, suffixed `_2`, `_3`, … past the codes already held. */
  async #freeCode(em: EntityManager, defaultName: string): Promise<string> {
    const base = slugify(defaultName, { separator: '_', maxLength: CODE_BASE_MAX, fallback: 'reason' });
    const held = new Set(
      (
        await em.execute<Array<{ code: string }>>(
          `select "code" from "quote_decline_reasons" where "code" = ? or "code" like ?`,
          [base, `${base}\\_%`],
        )
      ).map((row) => row.code),
    );
    if (!held.has(base)) return base;
    for (let suffix = 2; ; suffix += 1) {
      const candidate = `${base}_${suffix}`;
      if (!held.has(candidate)) return candidate;
    }
  }

  #present(row: QuoteDeclineReason, language: string): QuoteDeclineReasonDto {
    return {
      id: row.id,
      code: row.code,
      defaultName: row.defaultName,
      name: row.name ?? {},
      label: declineReasonName(row, language),
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      position: row.position,
    };
  }
}
