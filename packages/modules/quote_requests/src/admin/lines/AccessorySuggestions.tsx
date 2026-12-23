import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { Button, InlineStatus, Input } from '@endora-commerce/admin-kit/ui';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { cn } from '@endora-commerce/admin-kit/lib';
import type {
  AccessorySource,
  AccessorySuggestionsState,
  SuggestedAccessory,
  SuggestedAccessoryProduct,
} from './useAccessorySuggestions.js';

/**
 * `specs/208-quote-line-editing/` (FR-017 – FR-019; U5) — the accessories suggested for the batch of
 * products just added, inline below the section the batch went into, on *Modify* and the create screen.
 *
 * - Each accessory once, with the names of the products that suggest it, a quantity (1 by default) and
 *   an `outline` *Add*. *Add* hands the caller the accessory, the quantity and the first suggester:
 *   the new line goes after that suggester's line, in its group. *Dismiss* closes the panel and adds
 *   nothing.
 * - An accessory already on the quote — following the caller's current `lines` — is marked in text.
 * - Loading, failure (with *Retry*) and "no accessory" are said in a `role="status"` region that is
 *   mounted while idle, so each is announced. A batch with no accessory shows nothing (US4 scenario 5):
 *   no panel, the sentence for a screen reader only. Nothing here takes focus on its own, and a failure
 *   blocks nothing.
 * - *Dismiss* removes the button that had focus, so focus moves to `returnFocusRef` (the control
 *   that added the batch, typically) or, without one, to the panel's own place in the page, so the
 *   next Tab continues after it rather than from the top of the page.
 * - A line added through *Add* is the caller's to add **without** calling `suggest` for it.
 * - Without `catalog:read` (`state.enabled` false) it renders nothing.
 */
export interface AccessoryAddition {
  readonly accessory: SuggestedAccessoryProduct;
  /** A whole number of 1 or more. */
  readonly quantity: number;
  /** The batch product the new line goes after, as the caller passed it to `suggest`. */
  readonly firstSuggester: AccessorySource;
}

export interface AccessorySuggestionsProps {
  readonly state: AccessorySuggestionsState;
  /** The quote's current lines (saved and unsaved); a line without a product is ignored. */
  readonly lines: readonly { readonly productId?: string | null | undefined }[];
  /** Add the accessory as a line. Do not call `suggest` for it: suggestions go one level deep. */
  readonly onAdd: (addition: AccessoryAddition) => void;
  /** Where focus goes after *Dismiss*; omitted or unmounted = the panel's place in the page. */
  readonly returnFocusRef?: RefObject<HTMLElement | null> | undefined;
  /** Show only a batch suggested with this `scope`; omitted = any batch. */
  readonly scope?: string | null | undefined;
  readonly disabled?: boolean;
}

const QUANTITY_PATTERN = /^[1-9]\d*$/;

export function AccessorySuggestions(props: AccessorySuggestionsProps): ReactNode {
  const { state } = props;
  const t = useTranslation('quote_requests');
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<{ name: string; revision: number } | null>(null);
  const inScope = state.status !== 'idle' && (props.scope === undefined || (props.scope ?? null) === state.scope);
  // US4 scenario 5: a batch with no accessory shows no suggestion — no panel at all. Only the status
  // region, mounted while it loaded, says "none" to a screen reader.
  const none = inScope && state.status === 'ready' && state.suggestions.length === 0;
  const visible = inScope && !none;

  // A new batch replaces the "added" announcement of the previous one.
  useEffect(() => {
    setAdded(null);
  }, [state.suggestions, state.status]);

  if (!state.enabled) return null;

  const onLines = new Set(
    props.lines.flatMap((line) => (line.productId ? [line.productId.toLowerCase()] : [])),
  );

  let message: string | null = null;
  if (none) message = t('quoteLines.accessories.empty');
  else if (visible) {
    if (state.status === 'loading') message = t('quoteLines.accessories.loading');
    else if (state.status === 'error') message = t('quoteLines.accessories.unavailable');
    else if (added) message = t('quoteLines.accessories.added', { name: added.name });
    else message = t('quoteLines.accessories.count', { count: state.suggestions.length });
  }
  const announceOnly = visible && state.status === 'ready' && state.suggestions.length > 0;
  const dismiss = (): void => {
    state.dismiss();
    const target = props.returnFocusRef?.current;
    if (target?.isConnected) target.focus();
    else rootRef.current?.focus();
  };

  return (
    // One element in every state, the live region always at the same place in it, so React keeps the
    // region mounted from idle to loading and its first message is announced.
    <div
      ref={rootRef}
      // A programmatic focus target only (after *Dismiss*), never a Tab stop.
      tabIndex={-1}
      data-accessory-suggestions=""
      role={visible ? 'region' : undefined}
      aria-labelledby={visible ? titleId : undefined}
      aria-busy={visible && state.status === 'loading' ? true : undefined}
      className={cn('focus:outline-none', visible && 'mt-2 space-y-2 rounded-md border border-border bg-muted/30 p-3')}
    >
      {visible ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={titleId} className="text-sm font-semibold">
            {t('quoteLines.accessories.title')}
          </h3>
          <Button type="button" variant="ghost" size="sm" onClick={dismiss}>
            <X className="size-4" aria-hidden="true" />
            {t('quoteLines.accessories.dismiss')}
          </Button>
        </div>
      ) : null}
      <InlineStatus
        tone={state.status === 'error' ? 'error' : 'info'}
        visuallyHidden={!visible || announceOnly}
        revision={added?.revision ?? 0}
      >
        {message}
      </InlineStatus>
      {visible && state.status === 'error' ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={(event): void => {
            const hadFocus = document.activeElement === event.currentTarget;
            state.retry();
            // The button goes while the panel loads: focus it had stays in the panel, on its named region.
            if (hadFocus) rootRef.current?.focus();
          }}
        >
          {t('quoteLines.accessories.retry')}
        </Button>
      ) : null}
      {visible && state.status === 'ready' && state.suggestions.length > 0 ? (
        <ul className="divide-y divide-border">
          {state.suggestions.map((suggestion) => (
            <SuggestionItem
              key={suggestion.product.id}
              suggestion={suggestion}
              onQuote={onLines.has(suggestion.product.id.toLowerCase())}
              disabled={props.disabled}
              onAdd={(quantity) => {
                const firstSuggester = suggestion.suggestedBy[0]!;
                props.onAdd({ accessory: suggestion.product, quantity, firstSuggester });
                setAdded((current) => ({ name: suggestion.product.name, revision: (current?.revision ?? 0) + 1 }));
              }}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SuggestionItem(props: {
  suggestion: SuggestedAccessory;
  onQuote: boolean;
  disabled: boolean | undefined;
  onAdd: (quantity: number) => void;
}): ReactNode {
  const t = useTranslation('quote_requests');
  const { product, suggestedBy } = props.suggestion;
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const [quantity, setQuantity] = useState('1');
  const [invalid, setInvalid] = useState(false);

  const add = (): void => {
    const trimmed = quantity.trim();
    if (!QUANTITY_PATTERN.test(trimmed) || !Number.isSafeInteger(Number(trimmed))) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    props.onAdd(Number(trimmed));
  };

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-2">
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium break-words">{product.name}</p>
        <p className="text-xs text-muted-foreground">
          {t('quoteLines.identity.productCode')}: {product.sku}
        </p>
        <p className="text-xs text-muted-foreground">
          {t('quoteLines.accessories.suggestedBy', { names: suggestedBy.map((source) => source.name).join(', ') })}
        </p>
        {props.onQuote ? (
          <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Check className="size-3" aria-hidden="true" />
            {t('quoteLines.accessories.alreadyOnQuote')}
          </p>
        ) : null}
      </div>
      <div className="flex items-start gap-2">
        <div className="space-y-1">
          <Input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={quantity}
            disabled={props.disabled}
            aria-label={t('quoteLines.accessories.quantity', { name: product.name })}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(event) => {
              setQuantity(event.target.value);
              if (invalid) setInvalid(false);
            }}
            className="h-9 w-20 tabular-nums"
          />
          {invalid ? (
            <p id={errorId} className="text-xs text-destructive">
              {t('quoteLines.accessories.quantityInvalid')}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.disabled}
          onClick={add}
          aria-label={t('quoteLines.accessories.addNamed', { name: product.name })}
        >
          <Plus className="size-4" aria-hidden="true" />
          {t('quoteLines.accessories.add')}
        </Button>
      </div>
    </li>
  );
}
