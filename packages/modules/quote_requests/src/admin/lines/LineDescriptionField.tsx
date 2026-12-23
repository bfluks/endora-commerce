import { useId, type ReactNode } from 'react';
import { QUOTE_LINE_DESCRIPTION_MAX } from '@endora-commerce/contracts';
import { Label, Textarea } from '@endora-commerce/admin-kit/ui';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';

/**
 * `specs/208-quote-line-editing/` (FR-001, FR-003; U4) — the representative's description of one
 * line, on *Modify* and the create screen. Its label differs from the customer's note and carries
 * the hint that the customer sees it. A counter appears from 1800 characters; past 2000 the field
 * says so. `error` is the caller's, e.g. a server refusal at `items[i].lineDescription`, and wins
 * over the length message. Counter, hint and error are linked through `aria-describedby`.
 */
export interface LineDescriptionFieldProps {
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly onBlur?: () => void;
  /** A message for this field, e.g. the server's refusal of this line's description. */
  readonly error?: string | null | undefined;
  readonly disabled?: boolean;
  readonly id?: string;
  /** The line's product name (or number): the field's accessible name carries it. */
  readonly lineName?: string;
}

/** From this many characters the counter shows. */
export const LINE_DESCRIPTION_COUNTER_FROM = 1800;

export function LineDescriptionField(props: LineDescriptionFieldProps): ReactNode {
  const t = useTranslation('quote_requests');
  const generated = useId();
  const id = props.id ?? `line-description-${generated}`;
  const hintId = `${id}-hint`;
  const counterId = `${id}-counter`;
  const errorId = `${id}-error`;
  const length = props.value.length;
  const tooLong = length > QUOTE_LINE_DESCRIPTION_MAX;
  const error = props.error ?? (tooLong ? t('quoteLines.description.tooLong', { max: QUOTE_LINE_DESCRIPTION_MAX }) : null);
  const showCounter = length >= LINE_DESCRIPTION_COUNTER_FROM;
  const describedBy = [hintId, showCounter ? counterId : null, error ? errorId : null].filter(Boolean).join(' ');
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{t('quoteLines.description.label')}</Label>
      <p id={hintId} className="text-xs text-muted-foreground">
        {t('quoteLines.description.hint')}
      </p>
      <Textarea
        id={id}
        value={props.value}
        rows={2}
        placeholder={t('quoteLines.description.placeholder')}
        disabled={props.disabled}
        aria-label={props.lineName !== undefined ? t('quoteLines.line.descriptionOf', { name: props.lineName }) : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event): void => props.onChange(event.target.value)}
        onBlur={props.onBlur}
      />
      <div className="flex items-start justify-between gap-2 text-xs">
        {error ? (
          <p id={errorId} className="text-destructive">
            {error}
          </p>
        ) : (
          <span />
        )}
        {showCounter ? (
          <span id={counterId} className={tooLong ? 'tabular-nums text-destructive' : 'tabular-nums text-muted-foreground'} aria-live="polite">
            {length}/{QUOTE_LINE_DESCRIPTION_MAX}
          </span>
        ) : null}
      </div>
    </div>
  );
}
