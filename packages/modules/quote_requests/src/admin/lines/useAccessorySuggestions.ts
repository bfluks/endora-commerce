import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  QUOTE_ACCESSORY_SUGGESTIONS_PRODUCTS_MAX,
  quoteAccessorySuggestionsSchema,
  type QuoteAccessorySuggestions,
} from '@endora-commerce/contracts';
import { apiClient, useAuth } from '@endora-commerce/admin-kit/lib';

/**
 * `specs/208-quote-line-editing/` (FR-017 – FR-019; contracts/quote-line-api.md §4) — the accessories
 * to suggest for the batch of products just added to a quote, through
 * `POST /api/v1/admin/quote-requests/accessory-suggestions` (`rfqs:handle` and `catalog:read`).
 *
 * - The caller calls `suggest(batch)` once for each batch it adds — a picker confirm, a single add.
 * - A product the panel itself added (`AccessorySuggestions` reports it through `noteAddedFromPanel`
 *   before calling `onAdd`) is left out of the next `suggest`, so a caller whose one add path asks for
 *   suggestions after every add still stops at one level. That mark is used by the next `suggest` call,
 *   whichever it is.
 * - Without `catalog:read` the route refuses: the hook asks nothing and stays `idle`.
 * - Only the latest batch counts: a late answer for an older batch, or one arriving after `dismiss`,
 *   is dropped. A failure only sets `error`; it never touches the quote.
 * - Narrowed only by the administrator's own product visibility, which the route applies (owner
 *   decision 2026-12-22): a suggestion may be a product the quote's organisation cannot buy.
 */

/** A product of the batch just added, as the caller knows it. */
export interface AccessorySource {
  readonly productId: string;
  /** Shown in "Suggested by". */
  readonly name: string;
  /** The caller's own handle on the line it added, returned in `onAdd` (e.g. a draft line key). */
  readonly key?: string | undefined;
}

export type SuggestedAccessoryProduct = QuoteAccessorySuggestions['suggestions'][number]['product'];

export interface SuggestedAccessory {
  readonly product: SuggestedAccessoryProduct;
  /** The batch products that suggest it, in batch order; never empty. */
  readonly suggestedBy: readonly AccessorySource[];
}

/** `idle`: nothing asked, or dismissed. */
export type AccessorySuggestionsStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface SuggestOptions {
  /** Where the batch was added, e.g. a group key; the panel with the same `scope` shows it. */
  readonly scope?: string | null | undefined;
}

export interface AccessorySuggestionsState {
  /** `false` without `catalog:read`: nothing is asked and the panel renders nothing. */
  readonly enabled: boolean;
  readonly status: AccessorySuggestionsStatus;
  /** Each accessory once, in the route's order; `[]` unless `ready`. */
  readonly suggestions: readonly SuggestedAccessory[];
  /** The `scope` of the current batch; `null` when it was given none. */
  readonly scope: string | null;
  /** Ask for the batch just added; replaces whatever the panel showed. */
  suggest(batch: readonly AccessorySource[], options?: SuggestOptions): void;
  /** Ask again for the current batch, after an `error`. */
  retry(): void;
  /** Close the panel; nothing is added, and a pending answer is dropped. */
  dismiss(): void;
  /** For `AccessorySuggestions`: the next `suggest` leaves this product out. */
  noteAddedFromPanel(productId: string): void;
}

const lower = (id: string): string => id.toLowerCase();

async function fetchSuggestions(batch: readonly AccessorySource[]): Promise<SuggestedAccessory[]> {
  const sourceOf = new Map(batch.map((source) => [lower(source.productId), source]));
  const merged = new Map<string, { product: SuggestedAccessoryProduct; suggestedBy: AccessorySource[] }>();
  for (let start = 0; start < batch.length; start += QUOTE_ACCESSORY_SUGGESTIONS_PRODUCTS_MAX) {
    const chunk = batch.slice(start, start + QUOTE_ACCESSORY_SUGGESTIONS_PRODUCTS_MAX);
    const res = await apiClient.post<{ data: unknown }>('/api/v1/admin/quote-requests/accessory-suggestions', {
      productIds: chunk.map((source) => source.productId),
    });
    const parsed = quoteAccessorySuggestionsSchema.safeParse(res?.data);
    if (!parsed.success) throw new Error('accessory suggestions reply');
    for (const suggestion of parsed.data.suggestions) {
      const sources = suggestion.suggestedBy.flatMap((id) => sourceOf.get(lower(id)) ?? []);
      if (sources.length === 0) continue;
      const known = merged.get(lower(suggestion.product.id));
      if (known) {
        for (const source of sources) if (!known.suggestedBy.includes(source)) known.suggestedBy.push(source);
      } else {
        merged.set(lower(suggestion.product.id), { product: suggestion.product, suggestedBy: [...sources] });
      }
    }
  }
  return [...merged.values()];
}

export function useAccessorySuggestions(): AccessorySuggestionsState {
  const enabled = useAuth().hasPermission('catalog:read');
  const [status, setStatus] = useState<AccessorySuggestionsStatus>('idle');
  const [suggestions, setSuggestions] = useState<readonly SuggestedAccessory[]>([]);
  const [scope, setScope] = useState<string | null>(null);
  /** Bumped by every `suggest`, `retry` and `dismiss`: an answer for an older value is dropped. */
  const sequence = useRef(0);
  const batchRef = useRef<readonly AccessorySource[]>([]);
  const addedFromPanel = useRef(new Set<string>());

  useEffect(
    () => (): void => {
      sequence.current += 1;
    },
    [],
  );

  const run = useCallback((batch: readonly AccessorySource[]): void => {
    const ticket = ++sequence.current;
    setStatus('loading');
    setSuggestions([]);
    void fetchSuggestions(batch).then(
      (result) => {
        if (ticket !== sequence.current) return;
        setSuggestions(result);
        setStatus('ready');
      },
      () => {
        if (ticket === sequence.current) setStatus('error');
      },
    );
  }, []);

  const suggest = useCallback(
    (batch: readonly AccessorySource[], options?: SuggestOptions): void => {
      if (!enabled) return;
      const marked = addedFromPanel.current;
      addedFromPanel.current = new Set();
      const seen = new Set<string>();
      const distinct = batch.filter((source) => {
        const id = lower(source.productId);
        if (id.length === 0 || marked.has(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      // Only accessories added from the panel: one level deep, keep the list being worked through.
      if (distinct.length === 0) return;
      batchRef.current = distinct;
      setScope(options?.scope ?? null);
      run(distinct);
    },
    [enabled, run],
  );

  const retry = useCallback((): void => {
    if (enabled && batchRef.current.length > 0) run(batchRef.current);
  }, [enabled, run]);

  const dismiss = useCallback((): void => {
    sequence.current += 1;
    batchRef.current = [];
    setStatus('idle');
    setSuggestions([]);
  }, []);

  const noteAddedFromPanel = useCallback((productId: string): void => {
    addedFromPanel.current.add(lower(productId));
  }, []);

  return useMemo<AccessorySuggestionsState>(
    () => ({ enabled, status, suggestions, scope, suggest, retry, dismiss, noteAddedFromPanel }),
    [enabled, status, suggestions, scope, suggest, retry, dismiss, noteAddedFromPanel],
  );
}
