import type { QuoteCanceledBy } from '@endora-commerce/contracts';
import { beingChangedSql } from './change-request-state.js';
import type { ClosedPeriod } from './reporting-time-zone.js';

/**
 * `specs/225-quote-decline-reasons/` (FR-041 – FR-043, research R-11) — the one definition of the
 * admin list's closure filters and of the decline report's population, so a report count and the
 * list its link opens cannot disagree. Every condition is SQL over `quote_requests`, its columns
 * qualified by the alias MikroORM gives the list's table, or unqualified for the report.
 *
 * Each condition repeats `"status" = 'Canceled'` where it reads a closer or a reason: both columns
 * stay after an order completes a cancelled quote. Values are always parameters, never SQL text.
 */
export interface SqlCondition {
  readonly sql: string;
  readonly params: readonly unknown[];
}

export const CLOSED_STATUSES = ['Canceled', 'Expired', 'Superseded'] as const;
type ClosedStatus = (typeof CLOSED_STATUSES)[number];
const CLOSED_AT: Record<ClosedStatus, string> = {
  Canceled: 'canceled_at',
  Expired: 'expired_at',
  Superseded: 'superseded_at',
};

export interface ClosureFilter {
  readonly beingChanged?: boolean;
  readonly closedBy?: QuoteCanceledBy;
  /** The reason a code named, resolved first: `null` when the code names no reason. */
  readonly declineReason?: { readonly id: string | null };
  readonly withoutDeclineReason?: boolean;
  readonly closed?: ClosedPeriod;
  /**
   * The request's status filter, if any. The period reads only the closed statuses it names, so a
   * period with `status=Canceled` is one condition on `canceled_at` that the partial index serves.
   */
  readonly statuses?: readonly string[];
}

const column = (alias: string | undefined, name: string): string => (alias ? `${alias}."${name}"` : `"${name}"`);

/** The report's population: *Canceled* and shared — the predicate of `quote_requests_canceled_at_idx`. */
export function reportPopulationSql(alias?: string): string {
  return `${column(alias, 'status')} = 'Canceled' and ${column(alias, 'shared_with_customer')}`;
}

/** The half-open period on one closing column. */
function periodSql(alias: string | undefined, name: string, period: ClosedPeriod): SqlCondition {
  const sql: string[] = [];
  const params: unknown[] = [];
  if (period.start) {
    sql.push(`${column(alias, name)} >= ?`);
    params.push(period.start);
  }
  if (period.end) {
    sql.push(`${column(alias, name)} < ?`);
    params.push(period.end);
  }
  return { sql: sql.length > 0 ? sql.join(' and ') : `${column(alias, name)} is not null`, params };
}

/** The conditions of `filter`, each to be joined by `and` with the request's others. */
export function closureConditions(filter: ClosureFilter, alias?: string): SqlCondition[] {
  const conditions: SqlCondition[] = [];
  const canceled = `${column(alias, 'status')} = 'Canceled'`;
  if (filter.beingChanged) conditions.push({ sql: beingChangedSql(alias), params: [] });
  if (filter.closedBy) {
    // A discarded draft was never shared; a closer not recorded is null and equals neither value.
    conditions.push({
      sql: `${reportPopulationSql(alias)} and ${column(alias, 'canceled_by')} = ?`,
      params: [filter.closedBy],
    });
  }
  if (filter.declineReason) {
    conditions.push(
      filter.declineReason.id === null
        ? { sql: 'false', params: [] }
        : { sql: `${canceled} and ${column(alias, 'decline_reason_id')} = ?`, params: [filter.declineReason.id] },
    );
  }
  if (filter.withoutDeclineReason) {
    conditions.push({ sql: `${reportPopulationSql(alias)} and ${column(alias, 'decline_reason_id')} is null`, params: [] });
  }
  if (filter.closed) {
    const statuses = CLOSED_STATUSES.filter((status) => filter.statuses === undefined || filter.statuses.includes(status));
    if (statuses.length === 0) {
      conditions.push({ sql: 'false', params: [] });
    } else {
      const arms = statuses.map((status) => {
        const period = periodSql(alias, CLOSED_AT[status], filter.closed!);
        return { sql: `${column(alias, 'status')} = '${status}' and ${period.sql}`, params: period.params };
      });
      conditions.push(
        arms.length === 1
          ? arms[0]!
          : { sql: `(${arms.map((arm) => `(${arm.sql})`).join(' or ')})`, params: arms.flatMap((arm) => arm.params) },
      );
    }
  }
  return conditions;
}
