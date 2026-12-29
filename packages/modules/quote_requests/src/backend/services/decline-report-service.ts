import type { EntityManager } from '@mikro-orm/postgresql';
import {
  pickOperatorText,
  type AdminQuoteDeclineReport,
  type AdminQuoteDeclineReportQuery,
  type QuoteCanceledBy,
} from '@endora-commerce/contracts';
import { orgConstraintFor, orgScopeSql, reachesNoOrganization } from '@endora-commerce/platform/tenancy';
import { QuoteDeclineReason } from '../entities/quote-decline-reason.entity.js';
import { closureConditions, reportPopulationSql, type SqlCondition } from './quote-closure-filter.js';
import { quoteVisibilitySql, type QuoteVisibility } from './quote-visibility.js';
import { closedPeriodIn } from './reporting-time-zone.js';

type Report = AdminQuoteDeclineReport['data'];
type Row = Report['rows'][number];

export interface DeclineReportDeps {
  readonly emFactory: () => EntityManager;
  readonly quoteVisibility: Pick<QuoteVisibility, 'current'>;
  readonly reportingTimeZone: () => Promise<string>;
}

/**
 * `specs/225-quote-decline-reasons/` (FR-042, FR-043, SC-003; admin-api.md §5) — shared *Canceled*
 * quotes of a period, counted by reason and closer in one grouped read through
 * `quote_requests_canceled_at_idx`.
 *
 * Raw SQL is not reached by the tenant filter, so the reader's Organization reach and the visibility
 * setting are applied here, as the list applies them; a reach that holds no Organization answers
 * zeros without a query, never an unrestricted count. A missing tenant context throws.
 */
export class DeclineReportService {
  constructor(private readonly deps: DeclineReportDeps) {}

  async report(range: AdminQuoteDeclineReportQuery, language: string): Promise<Report> {
    const timeZone = await this.deps.reportingTimeZone();
    const constraint = orgConstraintFor();
    const answer: Report = {
      range: { from: range.from, to: range.to, timeZone },
      rows: [],
      totals: { customer: 0, admin: 0, closerNotRecorded: 0, total: 0 },
    };
    if (reachesNoOrganization(constraint)) return answer;
    const visibility = quoteVisibilitySql(await this.deps.quoteVisibility.current());

    const where: SqlCondition[] = [
      { sql: reportPopulationSql(), params: [] },
      ...closureConditions({ closed: closedPeriodIn(range, timeZone), statuses: ['Canceled'] }),
      ...(constraint.kind === 'all' ? [] : [orgScopeSql('"organization_id"', constraint)]),
      ...(visibility !== null ? [visibility] : []),
    ];
    const em = this.deps.emFactory();
    const groups = await em.execute<Array<{ reason_id: string | null; closer: QuoteCanceledBy | null; n: number }>>(
      `select "decline_reason_id" as "reason_id", "canceled_by" as "closer", count(*)::int as "n"
         from "quote_requests"
        where ${where.map((w) => `(${w.sql})`).join(' and ')}
        group by "decline_reason_id", "canceled_by"`,
      where.flatMap((w) => [...w.params]),
    );

    const ids = [...new Set(groups.flatMap((g) => (g.reason_id !== null && g.closer !== null ? [g.reason_id] : [])))];
    const reasons = new Map(
      (ids.length > 0 ? await em.find(QuoteDeclineReason, { id: { $in: ids } }) : []).map((r) => [r.id, r]),
    );
    const counts = new Map<string | null, { customer: number; admin: number }>();
    for (const group of groups) {
      if (group.closer === null) {
        answer.totals.closerNotRecorded += group.n;
        continue;
      }
      const cell = counts.get(group.reason_id) ?? { customer: 0, admin: 0 };
      cell[group.closer] += group.n;
      counts.set(group.reason_id, cell);
      answer.totals[group.closer] += group.n;
    }
    const { customer, admin } = answer.totals;
    answer.totals.total = customer + admin + answer.totals.closerNotRecorded;

    const share = (count: number, sum: number): number => (sum === 0 ? 0 : count / sum);
    const rowOf = (reason: Row['reason'], cell: { customer: number; admin: number }): Row => ({
      reason,
      customer: { count: cell.customer, share: share(cell.customer, customer) },
      admin: { count: cell.admin, share: share(cell.admin, admin) },
      total: { count: cell.customer + cell.admin, share: share(cell.customer + cell.admin, customer + admin) },
    });
    const named = [...counts.entries()]
      .filter((entry): entry is [string, { customer: number; admin: number }] => entry[0] !== null)
      .map(([id, cell]) => {
        const reason = reasons.get(id);
        if (!reason) throw new Error(`quote_requests: decline reason ${id} is stored on a quote and missing from the list.`);
        return { position: reason.position, row: rowOf({ code: reason.code, name: pickOperatorText(reason.name, language, reason.defaultName), archived: reason.archivedAt != null }, cell) };
      })
      .sort((a, b) => b.row.total.count - a.row.total.count || a.position - b.position)
      .map((entry) => entry.row);
    const none = counts.get(null);
    answer.rows = none ? [...named, rowOf(null, none)] : named;
    return answer;
  }
}
