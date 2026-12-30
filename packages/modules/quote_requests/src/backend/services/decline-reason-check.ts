import type { EntityManager } from '@mikro-orm/postgresql';
import { ERROR_CODES } from '@endora-commerce/contracts';
import { HttpError } from '@endora-commerce/platform/http';

/**
 * `specs/225-quote-decline-reasons/` (research R-03, R-05) — judged inside the decline's or cancel's
 * Command, after its not-found and status refusals and before the quote row's lock: a caller who
 * may not see a quote never learns whether a reason is required, and a 404 never waits for the list.
 *
 * Every list write takes the list's lock exclusively, a judgement takes it shared: a decline sees
 * the list before or after a write, never halfway, and its reason cannot be deleted under it. A list
 * write never locks a quote row, so the lock order is one way only.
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
 * Takes the list's lock only when there is something to judge: a named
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
