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
 * - A saved quote's stored lines are read with `GET :id/line-catalog` (`rfqs:handle` only), asked
 *   again when the set of stored products changes — not when a price, a quantity or the status does.
 * - Lines not saved yet (an addition on *Modify*, the create screen) are read with
 *   `POST line-catalog`, only for product keys not answered yet, in batches of at most 200. That
 *   route needs `catalog:read`; without it the hook does not ask, and those lines read as unanswered.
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
  const { quoteRequestId, salesChannelId } = options;
  const canReadCatalog = useAuth().hasPermission('catalog:read');
  const savedKeys = keySet(options.savedLines);
  const unsavedKeys = keySet(options.unsavedLines);

  const [shape, setShape] = useState<Pick<QuoteLineCatalog, 'columns' | 'kind'> | null>(null);
  const [entries, setEntries] = useState<ReadonlyMap<string, QuoteLineCatalogEntry>>(new Map());
  const [getState, setGetState] = useState<LineCatalogStatus>(quoteRequestId ? 'loading' : 'ready');
  const [postState, setPostState] = useState<LineCatalogStatus>('ready');
  const [nonce, setNonce] = useState(0);
  /** Keys a POST answered or is asking, so a key is asked once. */
  const asked = useRef(new Set<string>());
  const inFlight = useRef(0);

  const merge = useCallback((catalog: QuoteLineCatalog, fromQuote: boolean): void => {
    setShape((current) => (fromQuote || current === null ? { columns: catalog.columns, kind: catalog.kind } : current));
    setEntries((current) => {
      const next = new Map(current);
      for (const [key, entry] of Object.entries(catalog.entries)) next.set(key.toLowerCase(), entry);
      return next;
    });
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
        merge(parsed.data, true);
        setGetState('ready');
      } catch {
        if (!cancelled) setGetState('error');
      }
    })();
    return (): void => {
      cancelled = true;
    };
    // `savedKeys` re-asks when the stored products change; `nonce` is *Retry*.
  }, [quoteRequestId, savedKeys, nonce, merge]);

  useEffect(() => {
    if (!canReadCatalog) return;
    const missing = refsOf(unsavedKeys).filter((ref) => !asked.current.has(keyOf(ref)));
    if (missing.length === 0) return;
    for (const ref of missing) asked.current.add(keyOf(ref));
    // Not cancelled on cleanup: an answer only fills the cache, which stays valid whatever renders next.
    inFlight.current += 1;
    setPostState('loading');
    void (async (): Promise<void> => {
      let failed = false;
      try {
        for (let start = 0; start < missing.length; start += QUOTE_LINE_CATALOG_LINES_MAX) {
          const batch = missing.slice(start, start + QUOTE_LINE_CATALOG_LINES_MAX);
          const res = await apiClient.post<{ data: unknown }>('/api/v1/admin/quote-requests/line-catalog', {
            ...(salesChannelId ? { salesChannelId } : {}),
            lines: batch.map((ref) => ({ productId: ref.productId, variantId: ref.variantId ?? null })),
          });
          const parsed = quoteLineCatalogSchema.safeParse(res?.data);
          if (!parsed.success) throw new Error('line catalogue reply');
          merge(parsed.data, false);
        }
      } catch {
        failed = true;
        // Asked again on *Retry* or when the lines change.
        for (const ref of missing) asked.current.delete(keyOf(ref));
      } finally {
        inFlight.current -= 1;
        if (failed) setPostState('error');
        else if (inFlight.current === 0) setPostState((current) => (current === 'error' ? current : 'ready'));
      }
    })();
  }, [canReadCatalog, unsavedKeys, salesChannelId, nonce, merge]);

  const retry = useCallback((): void => {
    setPostState((current) => (current === 'error' ? 'ready' : current));
    setNonce((n) => n + 1);
  }, []);

  return useMemo<LineCatalogState>(() => {
    const status: LineCatalogStatus =
      getState === 'error' || postState === 'error' ? 'error' : getState === 'loading' || postState === 'loading' ? 'loading' : 'ready';
    return {
      status,
      columns: shape?.columns ?? [],
      kind: shape?.kind ?? null,
      entryOf: (productId, variantId) => entries.get(keyOf({ productId, variantId })) ?? null,
      retry,
    };
  }, [getState, postState, shape, entries, retry]);
}
