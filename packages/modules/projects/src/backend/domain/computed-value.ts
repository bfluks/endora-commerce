/**
 * The rule of a Project's computed value (`specs/223-project-value-and-parties/`
 * FR-001 – FR-009, FR-007a, research R-5). Pure: the records come in already
 * read from their owners, beside the Organization each was linked for, and the
 * answer goes out to be stored or shown. Nothing here reads, writes or asks a
 * permission.
 *
 * - **Orders win** (FR-001): with at least one counting order the value is the
 *   sum of their net amounts (`OrderRecord.subtotal`, FR-008), in the currency
 *   of the earliest placed one; counting orders in another currency are left
 *   out and named (FR-009). Every order counts but a *cancelled* one (FR-007).
 * - **Otherwise the latest quote** (FR-005): the most recently created one
 *   neither *Canceled*, *Expired* nor *Superseded* (all three have ended; the
 *   owner's decision of 2026-12-28 on *Superseded*), else the most recently created whatever
 *   its status, among those that have an amount (FR-006). Its amount, currency
 *   and agreement are the ones `quote_requests` publishes.
 * - **Otherwise none.** Orders and quotes are never added together; an
 *   opportunity never counts (FR-002).
 * - **A record whose Organization is not the link's** does not count, even when
 *   its new Organization is on the Project too (FR-007a) — unless either of the
 *   two is being merged, which is not a move.
 * - **Same moment**: the lower number is earlier, digit runs compared as
 *   numbers (`RFQ-9` before `RFQ-10`); then the lower id.
 *
 * Amounts are decimal strings of at most two places, added as `bigint`
 * hundredths, so no cent is ever lost to floating point.
 */

import {
  ORDER_STATUS_CANCELLED,
  type QuoteRequestAmount,
  type QuoteRequestAgreement,
  type QuoteRequestStatus,
} from '@endora-commerce/contracts';

/** A linked order, as its owner answered it, beside the Organization of its link. */
export interface ValueOrder {
  kind: 'order';
  id: string;
  number: string;
  organizationId: string;
  linkOrganizationId: string;
  status: string;
  /** The net amount of the goods (`OrderRecord.subtotal`). */
  subtotal: string;
  currency: string;
  placedAt: Date;
}

/** A linked quote, as its owner answered it, with the amount it publishes (`null`: none published). */
export interface ValueQuote {
  kind: 'quote_request';
  id: string;
  number: string;
  organizationId: string;
  linkOrganizationId: string;
  status: string;
  createdAt: Date;
  amount: QuoteRequestAmount | null;
}

/** A linked opportunity — listed so that the rule visibly ignores it (FR-002). */
export interface ValueOpportunity {
  kind: 'opportunity';
  id: string;
}

/** A quote linked while Quote Requests is off: known to be linked, not readable. */
export interface ValueQuoteUnavailable {
  kind: 'quote_request_unavailable';
  id: string;
}

export type ValueRecord = ValueOrder | ValueQuote | ValueOpportunity | ValueQuoteUnavailable;

export interface ValueInput {
  records: readonly ValueRecord[];
  /**
   * Organizations being merged or merged away (`mergeWriteRefusal`): a record
   * or a link naming one of them counts although the two differ (FR-007a).
   */
  mergingOrganizationIds?: readonly string[];
}

export type ComputedValueSource = 'orders' | 'quote';
export type LeftOutReason = 'currency' | 'organization_changed';

export interface CountedRecord {
  kind: 'order' | 'quote_request';
  recordId: string;
  amount: string;
  currency: string;
}

export interface LeftOutRecord {
  kind: 'order' | 'quote_request';
  recordId: string;
  number: string;
  amount: string | null;
  currency: string | null;
  reason: LeftOutReason;
}

export interface ComputedProjectValue {
  /**
   * `null`: nothing to compute from. `quote` with a `null` amount is the
   * *awaiting* state — quotes are linked, no order counts, and Quote Requests
   * is off — which never arises otherwise.
   */
  source: ComputedValueSource | null;
  amount: string | null;
  currency: string | null;
  agreement: QuoteRequestAgreement | null;
  /** The quote the figure comes from, set exactly when `source` is `quote` and there is an amount. */
  quoteRequestId: string | null;
  counted: CountedRecord[];
  leftOut: LeftOutRecord[];
}

const AMOUNT = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;
const numbers = new Intl.Collator('en', { numeric: true });
const ENDED_QUOTE_STATUSES: ReadonlySet<string> = new Set<QuoteRequestStatus>(['Canceled', 'Expired', 'Superseded']);

function toCents(amount: string, recordId: string): bigint {
  const match = AMOUNT.exec(amount);
  if (!match) throw new RangeError(`Record ${recordId}: "${amount}" is not a decimal amount of at most two places`);
  const cents = BigInt(match[2] as string) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] === '-' ? -cents : cents;
}

function fromCents(cents: bigint): string {
  const sign = cents < 0n ? '-' : '';
  const absolute = cents < 0n ? -cents : cents;
  return `${sign}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`;
}

/** Negative when `a` is earlier than `b`: moment, then number as a person reads it, then id. */
function chronological(a: { at: Date; number: string; id: string }, b: { at: Date; number: string; id: string }): number {
  return a.at.getTime() - b.at.getTime() || numbers.compare(a.number, b.number) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function computeProjectValue(input: ValueInput): ComputedProjectValue {
  const merging = new Set(input.mergingOrganizationIds ?? []);
  const leftOut: LeftOutRecord[] = [];
  const keeps = (record: ValueOrder | ValueQuote): boolean =>
    record.organizationId === record.linkOrganizationId ||
    merging.has(record.organizationId) ||
    merging.has(record.linkOrganizationId);

  const orders: ValueOrder[] = [];
  const quotes: ValueQuote[] = [];
  let quotesUnavailable = false;
  for (const record of input.records) {
    if (record.kind === 'opportunity') continue;
    if (record.kind === 'quote_request_unavailable') {
      quotesUnavailable = true;
      continue;
    }
    if (keeps(record)) {
      if (record.kind === 'order') orders.push(record);
      else quotes.push(record);
      continue;
    }
    leftOut.push(
      record.kind === 'order'
        ? { kind: 'order', recordId: record.id, number: record.number, amount: record.subtotal, currency: record.currency, reason: 'organization_changed' }
        : {
            kind: 'quote_request',
            recordId: record.id,
            number: record.number,
            amount: record.amount?.amount ?? null,
            currency: record.amount?.currency ?? null,
            reason: 'organization_changed',
          },
    );
  }

  const counting = orders
    .filter((candidate) => candidate.status !== ORDER_STATUS_CANCELLED)
    .sort((a, b) => chronological({ ...a, at: a.placedAt }, { ...b, at: b.placedAt }));
  const earliest = counting[0];
  if (earliest) {
    let cents = 0n;
    const counted: CountedRecord[] = [];
    for (const candidate of counting) {
      const amount = toCents(candidate.subtotal, candidate.id);
      if (candidate.currency !== earliest.currency) {
        leftOut.push({
          kind: 'order',
          recordId: candidate.id,
          number: candidate.number,
          amount: candidate.subtotal,
          currency: candidate.currency,
          reason: 'currency',
        });
        continue;
      }
      cents += amount;
      counted.push({ kind: 'order', recordId: candidate.id, amount: fromCents(amount), currency: candidate.currency });
    }
    return {
      source: 'orders',
      amount: fromCents(cents),
      currency: earliest.currency,
      agreement: null,
      quoteRequestId: null,
      counted,
      leftOut,
    };
  }

  const priced = quotes
    .filter((candidate) => candidate.amount !== null && candidate.amount.amount !== null && candidate.amount.currency !== null)
    .sort((a, b) => chronological({ ...b, at: b.createdAt }, { ...a, at: a.createdAt }));
  const latest = priced.find((candidate) => !ENDED_QUOTE_STATUSES.has(candidate.status)) ?? priced[0];
  if (latest?.amount?.amount && latest.amount.currency) {
    const amount = fromCents(toCents(latest.amount.amount, latest.id));
    return {
      source: 'quote',
      amount,
      currency: latest.amount.currency,
      agreement: latest.amount.agreement,
      quoteRequestId: latest.id,
      counted: [{ kind: 'quote_request', recordId: latest.id, amount, currency: latest.amount.currency }],
      leftOut,
    };
  }

  if (quotesUnavailable) {
    return { source: 'quote', amount: null, currency: null, agreement: null, quoteRequestId: null, counted: [], leftOut };
  }
  return { source: null, amount: null, currency: null, agreement: null, quoteRequestId: null, counted: [], leftOut };
}
