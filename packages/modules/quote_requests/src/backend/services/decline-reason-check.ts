import type { EntityManager } from '@mikro-orm/postgresql';
import { ERROR_CODES } from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';

/**
 * `specs/225-quote-decline-reasons/` (FR-010, FR-011, FR-015; research R-03, R-05) — whether a
 * decline or cancel may go ahead with the reason it names, judged **inside** its Command.
 *
 * The order of a decline's and a cancel's refusals (R-05, FR-065), of which this is step 3:
 *
 *  1. not found, on a plain read and before any lock — one body for an id that is unknown,
 *     malformed, of another Organization, unshared (customer) or hidden (administrator);
 *  2. superseded, the status, the version or revision the caller read;
 *  3. **the list's lock, then the reason** — here;
 *  4. the quote row's lock (`lockUnchangedRow`), with steps 1–2 judged again on the locked row: its
 *     version is the one read, so nothing of them can have changed.
 *
 * So a caller who may not see a quote never learns whether a reason is required, and a 404 never
 * waits for the list's lock.
 *
 * **The list's lock.** Every write to the list takes it exclusively (`decline-reason-service.ts`);
 * a decline that names a reason, or whose path requires one, takes it shared, so declines never
 * wait for each other. A decline therefore sees the list as it stands before or after an add or an
 * archive, never halfway, and the reason it names cannot be deleted under it. The lock is taken
 * before the quote row and held to the end of the transaction; a list write never locks a quote
 * row, so the order is one way only.
 */

/** The key of the list's advisory lock, the repository's `hashtextextended` pattern. */
const DECLINE_REASON_LIST_LOCK_KEY = 'quote_requests.decline_reasons';

/** The list's advisory lock, on the caller's transaction until it ends. */
export async function lockDeclineReasonList(em: EntityManager, mode: 'exclusive' | 'shared'): Promise<void> {
  await em.execute(
    `select ${mode === 'shared' ? 'pg_advisory_xact_lock_shared' : 'pg_advisory_xact_lock'}(hashtextextended(?, 0))`,
    [DECLINE_REASON_LIST_LOCK_KEY],
  );
}

/** The reason a write stores: its id for the column, its code for the audit entry and the event. */
export interface ChosenDeclineReason {
  readonly id: string;
  readonly code: string;
}

export interface DeclineReasonJudgement {
  /** The code the caller named (already `^[a-z0-9_]{1,64}$` by the body's schema); absent = none. */
  readonly reasonCode?: string | null | undefined;
  /**
   * Whether this path requires a reason while the list has an active one (`requireDeclineReason`).
   * The caller has already left it off for an unshared draft (FR-014) and for the command port
   * (FR-015).
   */
  readonly required: boolean;
}

export function declineReasonUnavailable(): HttpError {
  return new HttpError(
    422,
    ERROR_CODES.RFQ_DECLINE_REASON_UNAVAILABLE,
    'The chosen decline reason does not exist or is archived.',
  );
}

/**
 * Step 3 of the order above. Takes the list's lock only when there is something to judge: a named
 * reason, or a path that requires one. Answers the named reason, or `null` when none is named and
 * none is required now.
 *
 * - Named, but unknown or archived: `422 RFQ_DECLINE_REASON_UNAVAILABLE`, whether or not one is
 *   required (FR-011).
 * - None named, the path requires one and the list has an active one:
 *   `422 RFQ_DECLINE_REASON_REQUIRED` (FR-010). With none active nothing is asked (DR-1).
 *
 * The list is platform-wide configuration (`@GlobalEntity`); the reads are raw SQL on the
 * Command's transaction, after the lock, so they see the list as committed then.
 */
export async function judgeDeclineReason(
  em: EntityManager,
  judgement: DeclineReasonJudgement,
): Promise<ChosenDeclineReason | null> {
  const code = judgement.reasonCode ?? null;
  if (code === null && !judgement.required) return null;
  await lockDeclineReasonList(em, 'shared');
  if (code !== null) {
    const [row] = await em.execute<Array<{ id: string; archived: boolean }>>(
      `select "id", "archived_at" is not null as "archived" from "quote_decline_reasons" where "code" = ?`,
      [code],
    );
    if (!row || row.archived) throw declineReasonUnavailable();
    return { id: row.id, code };
  }
  const [active] = await em.execute<Array<{ one: number }>>(
    `select 1 as "one" from "quote_decline_reasons" where "archived_at" is null limit 1`,
  );
  if (active) {
    throw new HttpError(422, ERROR_CODES.RFQ_DECLINE_REASON_REQUIRED, 'A decline reason is required.');
  }
  return null;
}
