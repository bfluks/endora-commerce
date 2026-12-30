import { memo, useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { EyeOff, Trash2 } from 'lucide-react';
import { SEPARATOR_TITLE_MAX } from '@endora-commerce/contracts';
import { Button, Input, TableRow } from '@endora-commerce/admin-kit/ui';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { isSeparatorDraft, separatorTitleError } from './separators.js';
import { STICKY_SPAN_CONTENT } from './sticky-columns.js';

/**
 * `specs/208-quote-line-editing/` (FR-020 – FR-023; U2, U4, U5) — a separator among quote lines: a
 * titled row with no product, quantity, price or value.
 *
 * - `mode: 'read'` — one row whose heading cell (`<th scope="rowgroup">`, it heads the lines after
 *   it) spans the table's rendered column count; its title stays in view while the table scrolls.
 * - `mode: 'edit'` — the **content** of the spanning cell `LineGroupsEditor` renders for a line it
 *   is told is spanning (`isSpanning`): the editor's drag handle in a 44 px target, the title input
 *   (1–120 characters, checked on blur and when `showErrors` is set, e.g. after a save attempt), the
 *   *Move to group* menu, and *Remove*. Moves are announced by the editor's own live region.
 *
 * A separator in a group with no product line carries the cue that the customer does not see it.
 */
export type SeparatorRowProps =
  | {
      readonly mode: 'read';
      readonly title: string;
      /** The table's rendered column count. */
      readonly columnCount: number;
      readonly hiddenFromCustomer?: boolean;
    }
  | {
      readonly mode: 'edit';
      readonly title: string;
      readonly onTitleChange: (title: string) => void;
      readonly onRemove: () => void;
      /** The editor's slots for this row. */
      readonly handle?: ReactNode;
      readonly moveMenu?: ReactNode;
      readonly hiddenFromCustomer?: boolean;
      /** A message for this separator, e.g. the server's refusal of it; wins over the title rule. */
      readonly error?: string | null | undefined;
      /** Show the title's error without a blur, e.g. once a save was attempted. */
      readonly showErrors?: boolean;
      readonly disabled?: boolean;
      readonly id?: string;
    };

/**
 * `specs/208-quote-line-editing/` (sixth review round) — `LineGroupsEditor`'s `getLineMoveLabels` for
 * both quote editors: a separator's handle and menu trigger are named by its title, apart from each
 * other ("Reorder separator “X”", "Move separator “X”"), instead of the line labels composed around
 * its row name ("Move line Separator: X"). A product line keeps the line labels (`null`).
 */
export function useSeparatorMoveLabels<TRow>(): (row: TRow) => { handle: string; menu: string } | null {
  const t = useTranslation('quote_requests');
  return useCallback(
    (row: TRow) => {
      if (!isSeparatorDraft(row)) return null;
      const title = row.title.trim() || t('quoteLines.separator.titleLabel');
      return { handle: t('quoteLines.separator.handle', { title }), menu: t('quoteLines.separator.moveMenu', { title }) };
    },
    [t],
  );
}

function HiddenCue(): ReactNode {
  const t = useTranslation('quote_requests');
  return (
    <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
      <EyeOff className="size-3" aria-hidden="true" />
      {t('quoteLines.separator.hiddenEmptyGroup')}
    </span>
  );
}

export function SeparatorRow(props: SeparatorRowProps): ReactNode {
  if (props.mode === 'read') {
    return (
      <TableRow data-separator="">
        <th
          scope="rowgroup"
          colSpan={props.columnCount}
          className="bg-muted/50 p-2 text-left align-middle font-semibold break-words"
        >
          <div className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 ${STICKY_SPAN_CONTENT}`}>
            <span>{props.title}</span>
            {props.hiddenFromCustomer ? <HiddenCue /> : null}
          </div>
        </th>
      </TableRow>
    );
  }
  return <SeparatorEditor {...props} />;
}

/**
 * The latest `callback`, behind a function that keeps its identity: a memoised part handed it is not
 * drawn again because its row's parent made a new closure (issue #3700). Called from events only.
 */
function useStableCallback<A extends unknown[]>(callback: (...args: A) => void): (...args: A) => void {
  const ref = useRef(callback);
  useLayoutEffect(() => {
    ref.current = callback;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

/**
 * The edit row's shell: the editor's handle and menu, drawn anew by the editor on every render, sit
 * here; the title field and *Remove* are memoised parts with stable callbacks, so a keystroke in
 * another row (or in the request's terms) draws neither, and one in this title draws this row alone
 * (issue #3700, spec 208's rows).
 */
function SeparatorEditor(props: Extract<SeparatorRowProps, { mode: 'edit' }>): ReactNode {
  const t = useTranslation('quote_requests');
  const generated = useId();
  const id = props.id ?? `separator-${generated}`;
  const onTitleChange = useStableCallback(props.onTitleChange);
  const onRemove = useStableCallback(props.onRemove);
  const label = props.title.trim() || t('quoteLines.separator.titleLabel');
  return (
    <div className="flex items-start gap-2 py-1" role="group" aria-label={t('quoteLines.separator.ariaRow', { title: label })}>
      {props.handle ? <div className="flex min-h-11 min-w-11 items-center justify-center">{props.handle}</div> : null}
      <SeparatorTitleField
        id={id}
        title={props.title}
        disabled={props.disabled === true}
        error={props.error ?? null}
        showErrors={props.showErrors === true}
        hiddenFromCustomer={props.hiddenFromCustomer === true}
        onTitleChange={onTitleChange}
      />
      {props.moveMenu}
      <SeparatorRemoveButton label={label} disabled={props.disabled === true} onRemove={onRemove} />
    </div>
  );
}

const SeparatorTitleField = memo(function SeparatorTitleField(props: {
  id: string;
  title: string;
  disabled: boolean;
  /** A message for this separator, e.g. the server's refusal of it; wins over the title rule. */
  error: string | null;
  showErrors: boolean;
  hiddenFromCustomer: boolean;
  onTitleChange: (title: string) => void;
}): ReactNode {
  const t = useTranslation('quote_requests');
  const counterId = `${props.id}-counter`;
  const errorId = `${props.id}-error`;
  const [blurred, setBlurred] = useState(false);
  const rule = blurred || props.showErrors ? separatorTitleError(props.title) : null;
  const error =
    props.error ??
    (rule === 'required'
      ? t('quoteLines.separator.titleRequired')
      : rule === 'tooLong'
        ? t('quoteLines.separator.titleTooLong', { max: SEPARATOR_TITLE_MAX })
        : null);
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <Input
        id={props.id}
        value={props.title}
        disabled={props.disabled}
        className="font-semibold"
        aria-label={t('quoteLines.separator.titleLabel')}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${counterId} ${errorId}` : counterId}
        onChange={(event): void => props.onTitleChange(event.target.value)}
        onBlur={(): void => setBlurred(true)}
      />
      <div className="flex items-start justify-between gap-2 text-xs">
        {error ? (
          <p id={errorId} className="text-destructive">
            {error}
          </p>
        ) : props.hiddenFromCustomer ? (
          <HiddenCue />
        ) : (
          <span />
        )}
        <span id={counterId} className="tabular-nums text-muted-foreground">
          {props.title.trim().length}/{SEPARATOR_TITLE_MAX}
        </span>
      </div>
    </div>
  );
});

const SeparatorRemoveButton = memo(function SeparatorRemoveButton(props: {
  label: string;
  disabled: boolean;
  onRemove: () => void;
}): ReactNode {
  const t = useTranslation('quote_requests');
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-11"
      disabled={props.disabled}
      aria-label={t('quoteLines.separator.remove', { title: props.label })}
      onClick={props.onRemove}
    >
      <Trash2 aria-hidden="true" />
    </Button>
  );
});
