/**
 * The value in effect of a Project for one reader (`specs/223-project-value-and-parties/`
 * FR-003, FR-010, FR-014, research R-1 *The value in effect, and why it cannot leak*).
 *
 * One rule, stated twice and held equal by one table-driven test
 * (`backend/test/integration/projects/value-in-effect.test.ts`), the way
 * `visibility-rule.ts` and `visibleProjectSqlFor` are: {@link valueInEffect} for a row already
 * read, {@link valueInEffectSql} for a statement that sorts, pages or sums over it.
 *
 * | Setting | Source stored | The reader | Amount and currency |
 * | --- | --- | --- | --- |
 * | off | any | any | the manual value, state `manual` |
 * | on, overridden by hand | any | any | the manual value, state `manual` (FR-019 – FR-021) |
 * | on | none, or a merged Project | any | none, state `none` |
 * | on | orders, quote | may read that kind and passes the check on read | computed, state `computed` |
 * | on | orders, quote | anybody else | **both `NULL`**, state `unavailable` |
 *
 * *Passes the check on read*: a reader of limited reach only while the stored figure is
 * current (`computed_revision = value_revision`), and, when the reader is checked at all, the
 * quote the figure comes from is one their own read of `quote_requests` answered
 * ({@link ValueReader.permittedQuoteIds}). A quote-based figure without an amount — Quote
 * Requests was off when it was computed — is unavailable to everybody.
 *
 * Pure: who the reader is, what they may read and which quotes they see are gathered by
 * `ProjectValueReads` in `services/project-value-service.ts`; nothing here reads or asks.
 */

export type ValueState = 'manual' | 'none' | 'computed' | 'unavailable';

/** The stored columns of one Project the rule reads. */
export interface StoredValue {
  manualAmount: string | null;
  manualCurrency: string | null;
  computedAmount: string | null;
  computedCurrency: string | null;
  computedSource: 'orders' | 'quote' | null;
  computedAgreement: 'agreed' | 'partial' | 'none' | null;
  computedQuoteRequestId: string | null;
  valueRevision: number;
  computedRevision: number;
  merged: boolean;
  /** A person chose the manual value on this Project (`value_overridden`, DM-4); it holds an amount. */
  overridden: boolean;
}

/** What the rule needs of a reader — gathered once per request. */
export interface ValueReader {
  automaticValues: boolean;
  /** `orders:read` (the system: yes). */
  mayReadOrders: boolean;
  /** `rfqs:read` or `rfqs:handle`, and Quote Requests present. */
  mayReadQuotes: boolean;
  /** The reader's Organization reach is limited: a stored figure is theirs only while current. */
  limitedReach: boolean;
  /**
   * `null`: the reader is not checked (the system; full reach while `quote_requests.visibility`
   * is `everyone`). Otherwise the quotes a stored figure may come from for them: those their own
   * read answered, of the Organization they were linked for.
   */
  permittedQuoteIds: ReadonlySet<string> | null;
}

export interface ValueInEffect {
  amount: string | null;
  currency: string | null;
  state: ValueState;
  /** Only while `computed`. */
  source: 'orders' | 'quote' | null;
  /** Only while `computed` from a quote. */
  agreement: 'agreed' | 'partial' | 'none' | null;
}

/** Whether a computed figure may be answered to this reader — the condition both twins state. */
function passes(stored: StoredValue, reader: ValueReader): boolean {
  if (stored.merged || stored.computedSource === null) return false;
  if (reader.limitedReach && stored.computedRevision !== stored.valueRevision) return false;
  if (stored.computedSource === 'orders') return reader.mayReadOrders;
  return (
    stored.computedAmount !== null &&
    reader.mayReadQuotes &&
    (reader.permittedQuoteIds === null ||
      (stored.computedQuoteRequestId !== null && reader.permittedQuoteIds.has(stored.computedQuoteRequestId)))
  );
}

export function valueInEffect(stored: StoredValue, reader: ValueReader): ValueInEffect {
  // An override is shown to everybody who may see the Project, as every manual value is.
  if (!reader.automaticValues || stored.overridden) {
    return { amount: stored.manualAmount, currency: stored.manualCurrency, state: 'manual', source: null, agreement: null };
  }
  if (stored.merged || stored.computedSource === null) {
    return { amount: null, currency: null, state: 'none', source: null, agreement: null };
  }
  if (!passes(stored, reader)) return { amount: null, currency: null, state: 'unavailable', source: null, agreement: null };
  return {
    amount: stored.computedAmount,
    currency: stored.computedCurrency,
    state: 'computed',
    source: stored.computedSource,
    agreement: stored.computedSource === 'quote' ? stored.computedAgreement : null,
  };
}

/** The value in effect as SQL over `projects p`: a join to add, and the expressions it yields. */
export interface ValueSql {
  /** ` cross join lateral (…) v`, or `''` while the setting is off. */
  join: string;
  params: unknown[];
  /** `numeric`, `NULL` when there is none or it is unavailable. */
  amount: string;
  currency: string;
  /** `'manual' | 'none' | 'computed' | 'unavailable'`. */
  state: string;
}

/** The Postgres array literal of the permitted quotes; only uuids reach it. */
function uuidLiteral(ids: ReadonlySet<string>): string {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return `{${[...ids].filter((id) => UUID.test(id)).join(',')}}`;
}

/**
 * The SQL twin of {@link valueInEffect}. While the setting is off it adds nothing and names the
 * manual columns, so every statement is the one it was. On, one lateral per statement yields
 * `amount`, `currency` and `state` once, and every use names `v."…"`.
 */
export function valueInEffectSql(reader: ValueReader): ValueSql {
  if (!reader.automaticValues) {
    return { join: '', params: [], amount: `p."value_amount"`, currency: `p."value_currency"`, state: `'manual'` };
  }
  const literal = (value: boolean) => (value ? 'true' : 'false');
  const fresh = reader.limitedReach ? `p."computed_revision" = p."value_revision"` : 'true';
  const params: unknown[] = [];
  let permitted = 'true';
  if (reader.permittedQuoteIds !== null) {
    permitted = `p."computed_quote_request_id" = any(?::uuid[])`;
    params.push(uuidLiteral(reader.permittedQuoteIds));
  }
  const passesSql = `p."merged_into_project_id" is null and ${fresh} and (
      (p."computed_source" = 'orders' and ${literal(reader.mayReadOrders)})
      or (p."computed_source" = 'quote' and p."computed_amount" is not null and ${literal(reader.mayReadQuotes)} and ${permitted}))`;
  return {
    join: ` cross join lateral (
      select case when p."value_overridden" then p."value_amount" when k."passes" then p."computed_amount" end as "amount",
             case when p."value_overridden" then p."value_currency" when k."passes" then p."computed_currency" end as "currency",
             case when p."value_overridden" then 'manual'
                  when p."merged_into_project_id" is not null or p."computed_source" is null then 'none'
                  when k."passes" then 'computed' else 'unavailable' end as "state"
        from (select coalesce((${passesSql}), false) as "passes") k
    ) v`,
    params,
    amount: `v."amount"`,
    currency: `v."currency"`,
    state: `v."state"`,
  };
}
