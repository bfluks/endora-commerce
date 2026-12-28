import type { EntityManager } from '@mikro-orm/postgresql';
import {
  pickOperatorText,
  type QuoteCanceledBy,
  type QuoteDeclineReasonRecord,
  type QuoteDeclineReasonRef,
} from '@endora-commerce/contracts';
import { QuoteDeclineReason } from '../entities/quote-decline-reason.entity.js';
import type { QuoteRequest } from '../entities/quote-request.entity.js';

/**
 * `specs/225-quote-decline-reasons/` (FR-020, FR-021, FR-023, FR-025; research R-07) — how the
 * replies, the history and the read port name a quote's decline reason: from the **live** list,
 * archived reasons included, by the id a quote stores or the code a history entry stores. A rename
 * therefore shows everywhere, old quotes included (DR-7).
 *
 * The list is platform-wide (`@GlobalEntity`): reading it widens no reader's view of a quote.
 */

/** The reasons named by `ids` and `codes`, archived ones included: one read. */
export async function loadDeclineReasons(
  em: EntityManager,
  named: { readonly ids?: readonly (string | null | undefined)[]; readonly codes?: readonly (string | null | undefined)[] },
): Promise<DeclineReasonDirectory> {
  const ids = [...new Set((named.ids ?? []).filter((id): id is string => typeof id === 'string'))];
  const codes = [...new Set((named.codes ?? []).filter((code): code is string => typeof code === 'string'))];
  if (ids.length === 0 && codes.length === 0) return new DeclineReasonDirectory([]);
  const rows = await em.find(QuoteDeclineReason, {
    $or: [...(ids.length > 0 ? [{ id: { $in: ids } }] : []), ...(codes.length > 0 ? [{ code: { $in: codes } }] : [])],
  });
  return new DeclineReasonDirectory(rows);
}

/** The codes of decline reasons history `events` name (`payload.declineReasonCode`). */
export function declineReasonCodesOf(events: ReadonlyArray<{ readonly payload?: unknown }>): string[] {
  return events.flatMap((event) => {
    const code = (event.payload as Record<string, unknown> | null | undefined)?.['declineReasonCode'];
    return typeof code === 'string' ? [code] : [];
  });
}

export class DeclineReasonDirectory {
  readonly #byId: ReadonlyMap<string, QuoteDeclineReason>;
  readonly #byCode: ReadonlyMap<string, QuoteDeclineReason>;

  constructor(rows: readonly QuoteDeclineReason[]) {
    this.#byId = new Map(rows.map((row) => [row.id, row]));
    this.#byCode = new Map(rows.map((row) => [row.code, row]));
  }

  /** The reason of `id` by its code and its name in `language`, else its default name. */
  refById(id: string | null | undefined, language: string | null | undefined): QuoteDeclineReasonRef | null {
    const row = id ? this.#byId.get(id) : undefined;
    return row ? { code: row.code, name: pickOperatorText(row.name, language ?? '', row.defaultName) } : null;
  }

  refByCode(code: string | null | undefined, language: string | null | undefined): QuoteDeclineReasonRef | null {
    const row = code ? this.#byCode.get(code) : undefined;
    return row ? { code: row.code, name: pickOperatorText(row.name, language ?? '', row.defaultName) } : null;
  }

  /** Every name of the reason of `id`, as `QuoteRequestRecord.declineReason` carries it. */
  recordById(id: string | null | undefined): QuoteDeclineReasonRecord | null {
    const row = id ? this.#byId.get(id) : undefined;
    return row ? { code: row.code, defaultName: row.defaultName, name: { ...(row.name ?? {}) } } : null;
  }

  /** The codes this directory resolves, each to its name in `language`: what a customer payload is given. */
  refsByCode(language: string | null | undefined): ReadonlyMap<string, QuoteDeclineReasonRef> {
    return new Map([...this.#byCode.values()].map((row) => [row.code, { code: row.code, name: pickOperatorText(row.name, language ?? '', row.defaultName) }]));
  }
}

/**
 * The reply fields of a closed quote (admin-api.md §3, customer-api.md §5): its reason and who closed
 * it, **only while *Canceled***, and absent otherwise. `canceledBy: null` is a closer not recorded
 * (DR-18): no reply names one. The reason is never named by its id.
 */
export function quoteClosureFields(
  rfq: Pick<QuoteRequest, 'status' | 'declineReasonId' | 'canceledBy'>,
  reasons: DeclineReasonDirectory,
  language: string | null | undefined,
): { declineReason?: QuoteDeclineReasonRef | null; canceledBy?: QuoteCanceledBy | null } {
  if (rfq.status !== 'Canceled') return {};
  return { declineReason: reasons.refById(rfq.declineReasonId, language), canceledBy: rfq.canceledBy ?? null };
}
