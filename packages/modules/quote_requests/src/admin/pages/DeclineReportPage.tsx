import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import type { AdminQuoteDeclineReport } from '@endora-commerce/contracts';
import { apiClient, ApiError, formatDate, isDayRange } from '@endora-commerce/admin-kit/lib';
import {
  Badge,
  DateInput,
  EmptyState,
  Label,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@endora-commerce/admin-kit/ui';
import { ListPage, type ListPageLoad } from '@endora-commerce/admin-kit/components';
import { useTranslation, useTranslationContext } from '@endora-commerce/admin-kit/i18n';

type Report = AdminQuoteDeclineReport['data'];
type Row = Report['rows'][number];
type Side = 'customer' | 'admin';

const REPORT_ENDPOINT = '/api/v1/admin/quote-requests/decline-report';
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The last 30 days, today included, on this computer's calendar. */
function defaultPeriod(): { from: string; to: string } {
  const today = new Date();
  const day = (offset: number) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  return { from: day(29), to: day(0) };
}

/**
 * The list a count opens (admin-api.md §5): every quote the count holds and nothing else — shared,
 * *Canceled*, closed in the period, with the row's reason and the column's closer.
 */
export function reportLink(range: { from: string; to: string }, row: Row | 'all', side?: Side): string {
  const params = new URLSearchParams({ scope: 'all', status: 'Canceled', sharing: 'shared', closedFrom: range.from, closedTo: range.to });
  if (row !== 'all') {
    if (row.reason) params.set('declineReason', row.reason.code);
    else params.set('withoutDeclineReason', 'true');
  }
  if (side) params.set('closedBy', side);
  return `/quote-requests?${params.toString()}`;
}

/**
 * `specs/225-quote-decline-reasons/` (FR-042, FR-045; ui.md *Report*) — shared *Canceled* quotes of a
 * period by reason and closer. Each count opens the list holding exactly its quotes. A count of
 * nothing leads nowhere and is plain text, and so are the quotes whose closer is not recorded and,
 * while there are any, the total of the row without a reason: no filter names those quotes alone.
 * The period lives in the address, so the back button from the list returns to it.
 */
export function DeclineReportPage(): ReactNode {
  const own = useTranslation('quote_requests');
  const { language, tPlural } = useTranslationContext();
  const ids = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const [range, setRange] = useState(() => {
    const fallback = defaultPeriod();
    const from = searchParams.get('from');
    const to = searchParams.get('to');
    return { from: from && CALENDAR_DAY.test(from) ? from : fallback.from, to: to && CALENDAR_DAY.test(to) ? to : fallback.to };
  });
  const valid = isDayRange(range);
  const [report, setReport] = useState<Report | null>(null);
  const [load, setLoad] = useState<ListPageLoad>({ kind: 'loading' });
  const sequence = useRef(0);

  const read = useCallback(async (): Promise<void> => {
    if (!isDayRange(range)) return;
    const current = ++sequence.current;
    setLoad({ kind: 'loading' });
    try {
      const res = await apiClient.get<{ data: Report }>(`${REPORT_ENDPOINT}?from=${range.from}&to=${range.to}`);
      if (current !== sequence.current) return;
      setReport(res.data);
      setLoad({ kind: 'ready' });
    } catch (error) {
      if (current !== sequence.current) return;
      setLoad({ kind: 'error', message: error instanceof ApiError ? error.envelope.error.message : own('report.error') });
    }
  }, [range, own]);

  useEffect(() => {
    void read();
  }, [read]);

  useEffect(() => {
    if (!valid) return;
    setSearchParams(
      (current) => {
        if (current.get('from') === range.from && current.get('to') === range.to) return current;
        const next = new URLSearchParams(current);
        next.set('from', range.from);
        next.set('to', range.to);
        return next;
      },
      { replace: true },
    );
  }, [range, valid, setSearchParams]);

  const share = (value: number): string =>
    new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(value);
  const number = (value: number): string => new Intl.NumberFormat(language).format(value);
  const reasonName = (row: Row): string => row.reason?.name ?? own('report.row.noReason');
  /** What a column holds, in full: its heading may be shorter where a language needs the room. */
  const columnName: Record<Side | 'total', string> = {
    customer: own('report.column.customer.full'),
    admin: own('report.column.admin.full'),
    total: own('report.column.total'),
  };
  const columnHeadingText: Record<Side, string> = {
    customer: own('report.column.customer'),
    admin: own('report.column.admin'),
  };
  const columnHeading = (side: Side): ReactNode => (
    <TableHead scope="col" className="text-right max-sm:px-1 max-sm:text-xs">
      <span aria-hidden="true">{columnHeadingText[side]}</span>
      <span className="sr-only">{columnName[side]}</span>
    </TableHead>
  );

  /** A count, as a link to its list when it leads somewhere. */
  const count = (value: number, href: string | null, context: string): ReactNode =>
    value > 0 && href !== null ? (
      <Link
        to={href}
        className="inline-block tabular-nums underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:min-w-6 pointer-coarse:py-3"
        aria-label={tPlural('quote_requests', 'report.link.label', value, { count: number(value), context })}
      >
        {number(value)}
      </Link>
    ) : (
      <span className="tabular-nums">{number(value)}</span>
    );

  const cell = (row: Row, side: Side | 'total', shown: Report): ReactNode => {
    const value = row[side];
    const linked = side !== 'total' || row.reason !== null || shown.totals.closerNotRecorded === 0;
    return (
      <TableCell className="text-right whitespace-nowrap max-sm:px-1">
        {count(value.count, linked ? reportLink(shown.range, row, side === 'total' ? undefined : side) : null, `${reasonName(row)}, ${columnName[side]}`)}
        <span className="block text-xs text-muted-foreground sm:ml-1 sm:inline">({share(value.share)})</span>
      </TableCell>
    );
  };

  const rangeInvalidId = `${ids}-invalid`;
  const sharesNoteId = `${ids}-shares`;
  const toolbar = (
    <form
      className="flex flex-wrap items-end gap-3"
      aria-label={own('report.filter.label')}
      onSubmit={(event): void => event.preventDefault()}
    >
      <div className="space-y-1">
        <Label htmlFor={`${ids}-from`}>{own('report.filter.from')}</Label>
        <DateInput
          id={`${ids}-from`}
          className="min-h-11 sm:min-h-9"
          value={range.from}
          aria-invalid={!valid}
          aria-describedby={valid ? undefined : rangeInvalidId}
          onChange={(from): void => setRange((previous) => ({ ...previous, from }))}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${ids}-to`}>{own('report.filter.to')}</Label>
        <DateInput
          id={`${ids}-to`}
          className="min-h-11 sm:min-h-9"
          value={range.to}
          aria-invalid={!valid}
          aria-describedby={valid ? undefined : rangeInvalidId}
          onChange={(to): void => setRange((previous) => ({ ...previous, to }))}
        />
      </div>
      <p id={rangeInvalidId} role="alert" className={valid ? 'sr-only' : 'w-full text-sm text-destructive'}>
        {valid ? '' : own('report.filter.invalid')}
      </p>
      {report && load.kind === 'ready' ? (
        <p className="w-full text-xs text-muted-foreground">{own('report.timeZone', { zone: report.range.timeZone })}</p>
      ) : null}
    </form>
  );

  return (
    <ListPage
      title={own('report.title')}
      description={own('report.description')}
      toolbar={toolbar}
      load={valid ? load : { kind: 'ready' }}
      onRetry={(): void => void read()}
      count={report && valid ? own('report.count', { count: number(report.totals.total) }) : null}
    >
      {!valid || report === null ? null : report.totals.total === 0 ? (
        <EmptyState
          icon={<BarChart3 size={20} aria-hidden="true" />}
          title={own('report.empty.title')}
          description={own('report.empty.description')}
        />
      ) : (
        <div>
          <Table aria-describedby={sharesNoteId}>
            <TableCaption className="sr-only">
              {own('report.table.caption', { from: formatDate(report.range.from, language), to: formatDate(report.range.to, language) })}
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="max-sm:px-1 max-sm:text-xs">{own('report.column.reason')}</TableHead>
                {columnHeading('customer')}
                {columnHeading('admin')}
                <TableHead scope="col" className="text-right max-sm:px-1 max-sm:text-xs">{columnName.total}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((row) => (
                <TableRow key={row.reason?.code ?? ':none'}>
                  <TableHead scope="row" className="font-normal max-sm:px-1">
                    <span className={row.reason ? undefined : 'italic'}>{reasonName(row)}</span>
                    {row.reason?.archived ? (
                      <Badge variant="outline" className="ml-2 font-normal">
                        {own('report.row.archived')}
                      </Badge>
                    ) : null}
                  </TableHead>
                  {cell(row, 'customer', report)}
                  {cell(row, 'admin', report)}
                  {cell(row, 'total', report)}
                </TableRow>
              ))}
              {report.totals.closerNotRecorded > 0 ? (
                <TableRow>
                  <TableHead scope="row" className="font-normal max-sm:px-1">
                    {own('report.row.closerNotRecorded')}
                    <span className="block text-xs text-muted-foreground">{own('report.row.closerNotRecordedHint')}</span>
                  </TableHead>
                  <TableCell className="text-right text-muted-foreground max-sm:px-1">—</TableCell>
                  <TableCell className="text-right text-muted-foreground max-sm:px-1">—</TableCell>
                  <TableCell className="text-right max-sm:px-1">
                    <span className="tabular-nums">{number(report.totals.closerNotRecorded)}</span>
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableHead scope="row" className="max-sm:px-1">{own('report.row.total')}</TableHead>
                <TableCell className="text-right max-sm:px-1">
                  {count(report.totals.customer, reportLink(report.range, 'all', 'customer'), `${own('report.row.total')}, ${columnName.customer}`)}
                </TableCell>
                <TableCell className="text-right max-sm:px-1">
                  {count(report.totals.admin, reportLink(report.range, 'all', 'admin'), `${own('report.row.total')}, ${columnName.admin}`)}
                </TableCell>
                <TableCell className="text-right max-sm:px-1">
                  {count(report.totals.total, reportLink(report.range, 'all'), `${own('report.row.total')}, ${columnName.total}`)}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
          <p id={sharesNoteId} className="mt-2 text-xs text-muted-foreground">
            {own('report.sharesNote')}
          </p>
        </div>
      )}
    </ListPage>
  );
}

export default DeclineReportPage;
