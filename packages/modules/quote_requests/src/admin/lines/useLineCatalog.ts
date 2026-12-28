import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  QUOTE_LINE_CATALOG_LINES_MAX,
  quoteLineCatalogKey,
  quoteLineCatalogSchema,
  type QuoteLineCatalog,
  type QuoteLineCatalogEntry,
} from '@endora-commerce/contracts';
import { apiClient, useAuth } from '@endora-commerce/admin-kit/lib';

/**
 * `specs/208-quote-line-editing/` (FR-005, FR-007, FR-009, FR-010, FR-027; contracts/quote-line-api.md §3)
 * — the identification data of quote lines: the configured attribute columns, the kind attribute,
 * and per line its sku, thumbnail, column values and kind value.
 *
 * - A saved quote's stored lines are read with `GET :id/line-catalog` (`rfqs:read` or `rfqs:handle`), asked
 *   again when the set of stored products changes — not when a price, a quantity or the status does.
 * - Lines not saved yet (an addition on *Modify*, the create screen) are read with
 *   `POST line-catalog`, only for product keys not answered yet, in batches of at most 200. That
 *   route needs `catalog:read`; without it the hook does not ask, and those lines read as unanswered.
 *   The answers hold for one `salesChannelId`: on a change of channel the unsaved lines' entries are
 *   dropped and asked again, and an answer still in flight for the old channel is ignored.
 * - `status` is `error` while the GET failed or a POST failed for a line that is still unsaved; a
 *   failed line removed since leaves nothing to retry, so the error goes with it.
 *
 * The data only decorates the lines. While it loads, or when it fails, `entryOf` answers `null` and
 * the caller still renders every line, price and total. A line the admin may not see arrives as the
 * server's neutral entry (`exists: false`); the hook adds no visibility rule of its own.
 */

export interface LineCatalogLineRef {
  readonly productId: string;
  readonly variantId?: string | null | undefined;
}

export interface UseLineCatalogOptions {
  /** A saved quote: its stored lines are read through `GET :id/line-catalog`. */
  readonly quoteRequestId?: string | null | undefined;
  /** The quote's stored lines; the GET is asked again when their product keys change. */
  readonly savedLines?: readonly LineCatalogLineRef[] | undefined;
  /** Lines not saved yet, read through `POST line-catalog` (needs `catalog:read`). */
  readonly unsavedLines?: readonly LineCatalogLineRef[] | undefined;
  /** The channel of the thumbnails asked with the POST; the quote's channel on a saved quote. */
  readonly salesChannelId?: string | null | undefined;
}

export type LineCatalogStatus = 'loading' | 'ready' | 'error';

export interface LineCatalogState {
  /** `error`: the last read failed; `retry()` asks again. Lines render either way. */
  readonly status: LineCatalogStatus;
  /** The configured attribute columns that resolve, in setting order; `[]` until answered. */
  readonly columns: QuoteLineCatalog['columns'];
  /** The kind attribute; `null` = no per-kind summary (also until answered). */
  readonly kind: QuoteLineCatalog['kind'];
  /** The line's entry; `null` while not answered (loading, failed, or not asked). */
  entryOf(productId: string, variantId: string | null | undefined): QuoteLineCatalogEntry | null;
  retry(): void;
}

const keyOf = (line: LineCatalogLineRef): string =>
  quoteLineCatalogKey(line.productId.toLowerCase(), line.variantId ? line.variantId.toLowerCase() : null);

/** The distinct keys of `lines`, sorted, as one string: an effect dependency that ignores order. */
function keySet(lines: readonly LineCatalogLineRef[] | undefined): string {
  return [...new Set((lines ?? []).filter((line) => line.productId.length > 0).map(keyOf))].sort().join(',');
}

function refsOf(keys: string): LineCatalogLineRef[] {
  if (keys === '') return [];
  return keys.split(',').map((key) => {
    const [productId, variantId] = key.split(':') as [string, string];
    return { productId, variantId: variantId === '-' ? null : variantId };
  });
}

export function useLineCatalog(options: UseLineCatalogOptions): LineCatalogState {
  const { quoteRequestId } = options;
  const salesChannelId = options.salesChannelId ?? null;
  const canReadCatalog = useAuth().hasPermission('catalog:read');
  const savedKeys = keySet(options.savedLines);
  const unsavedKeys = keySet(options.unsavedLines);

  const [shape, setShape] = useState<Pick<QuoteLineCatalog, 'columns' | 'kind'> | null>(null);
  /** The GET's entries: the stored lines, in the quote's own channel. */
  const [savedEntries, setSavedEntries] = useState<ReadonlyMap<string, QuoteLineCatalogEntry>>(new Map());
  /** The POST's entries, all of one channel: `channel`. */
  const [unsaved, setUnsaved] = useState<{
    readonly channel: string | null;
    readonly entries: ReadonlyMap<string, QuoteLineCatalogEntry>;
    /** Keys whose last POST failed; an `error` only while one of them is still a line. */
    readonly failed: ReadonlySet<string>;
    readonly pending: number;
  }>(() => ({ channel: salesChannelId, entries: new Map(), failed: new Set(), pending: 0 }));
  const [getState, setGetState] = useState<LineCatalogStatus>(quoteRequestId ? 'loading' : 'ready');
  const [nonce, setNonce] = useState(0);
  /** Keys a POST answered or is asking for `askedChannel`, so a key is asked once per channel. */
  const asked = useRef(new Set<string>());
  const askedChannel = useRef<string | null>(salesChannelId);

  const mergeShape = useCallback((catalog: QuoteLineCatalog, fromQuote: boolean): void => {
    setShape((current) => (fromQuote || current === null ? { columns: catalog.columns, kind: catalog.kind } : current));
  }, []);

  useEffect(() => {
    if (!quoteRequestId) return;
    let cancelled = false;
    setGetState('loading');
    void (async (): Promise<void> => {
      try {
        const res = await apiClient.get<{ data: unknown }>(
          `/api/v1/admin/quote-requests/${encodeURIComponent(quoteRequestId)}/line-catalog`,
        );
        const parsed = quoteLineCatalogSchema.safeParse(res?.data);
        if (cancelled) return;
        if (!parsed.success) {
          setGetState('error');
          return;
        }
        mergeShape(parsed.data, true);
        setSavedEntries((current) => withEntries(current, parsed.data));
        setGetState('ready');
      } catch {
        if (!cancelled) setGetState('error');
      }
    })();
    return (): void => {
      cancelled = true;
    };
    // `savedKeys` re-asks when the stored products change; `nonce` is *Retry*.
  }, [quoteRequestId, savedKeys, nonce, mergeShape]);

  useEffect(() => {
    // Another channel: what was answered for the old one (thumbnails, visibility) no longer holds,
    // and an answer still in flight for it is dropped when it lands.
    if (askedChannel.current !== salesChannelId) {
      askedChannel.current = salesChannelId;
      asked.current = new Set();
      setUnsaved({ channel: salesChannelId, entries: new Map(), failed: new Set(), pending: 0 });
    }
    if (!canReadCatalog) return;
    const missing = refsOf(unsavedKeys).filter((ref) => !asked.current.has(keyOf(ref)));
    if (missing.length === 0) return;
    const channel = salesChannelId;
    const keys = missing.map(keyOf);
    for (const key of keys) asked.current.add(key);
    // Not cancelled on cleanup: an answer only fills the cache of its channel, which stays valid.
    const current = (state: typeof unsaved): boolean => state.channel === channel;
    setUnsaved((state) =>
      current(state) ? { ...state, failed: without(state.failed, keys), pending: state.pending + 1 } : state,
    );
    void (async (): Promise<void> => {
      let failed = false;
      try {
        for (let start = 0; start < missing.length; start += QUOTE_LINE_CATALOG_LINES_MAX) {
          const batch = missing.slice(start, start + QUOTE_LINE_CATALOG_LINES_MAX);
          const res = await apiClient.post<{ data: unknown }>('/api/v1/admin/quote-requests/line-catalog', {
            ...(channel ? { salesChannelId: channel } : {}),
            lines: batch.map((ref) => ({ productId: ref.productId, variantId: ref.variantId ?? null })),
          });
          const parsed = quoteLineCatalogSchema.safeParse(res?.data);
          if (!parsed.success) throw new Error('line catalogue reply');
          if (askedChannel.current !== channel) return;
          mergeShape(parsed.data, false);
          setUnsaved((state) => (current(state) ? { ...state, entries: withEntries(state.entries, parsed.data) } : state));
        }
      } catch {
        failed = true;
        // Asked again on *Retry* or when the lines change.
        if (askedChannel.current === channel) for (const key of keys) asked.current.delete(key);
      } finally {
        setUnsaved((state) =>
          current(state)
            ? { ...state, pending: state.pending - 1, failed: failed ? new Set([...state.failed, ...keys]) : state.failed }
            : state,
        );
      }
    })();
  }, [canReadCatalog, unsavedKeys, salesChannelId, nonce, mergeShape]);

  const retry = useCallback((): void => {
    setUnsaved((state) => (state.failed.size > 0 ? { ...state, failed: new Set() } : state));
    setNonce((n) => n + 1);
  }, []);

  return useMemo<LineCatalogState>(() => {
    const lines = new Set(unsavedKeys === '' ? [] : unsavedKeys.split(','));
    // A failure of a line since removed leaves nothing to retry.
    const postFailed = [...unsaved.failed].some((key) => lines.has(key));
    const postLoading = unsaved.pending > 0;
    const status: LineCatalogStatus =
      getState === 'error' || postFailed ? 'error' : getState === 'loading' || postLoading ? 'loading' : 'ready';
    return {
      status,
      columns: shape?.columns ?? [],
      kind: shape?.kind ?? null,
      entryOf: (productId, variantId) => {
        const key = keyOf({ productId, variantId });
        return savedEntries.get(key) ?? unsaved.entries.get(key) ?? null;
      },
      retry,
    };
  }, [getState, unsaved, unsavedKeys, shape, savedEntries, retry]);
}

function withEntries(
  current: ReadonlyMap<string, QuoteLineCatalogEntry>,
  catalog: QuoteLineCatalog,
): ReadonlyMap<string, QuoteLineCatalogEntry> {
  const next = new Map(current);
  for (const [key, entry] of Object.entries(catalog.entries)) next.set(key.toLowerCase(), entry);
  return next;
}

function without(set: ReadonlySet<string>, keys: readonly string[]): ReadonlySet<string> {
  if (!keys.some((key) => set.has(key))) return set;
  const next = new Set(set);
  for (const key of keys) next.delete(key);
  return next;
}
