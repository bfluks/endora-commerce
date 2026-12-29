import { useId, type ReactNode } from 'react';
import type { ProjectDetail, ProjectValue } from '@endora-commerce/contracts';
import { InlineEdit } from '@endora-commerce/admin-kit/components';
import { Input, Label } from '@endora-commerce/admin-kit/ui';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { normaliseAmount, valueLabel } from '../lib/labels.js';
import { AutomaticValuesOffError, useProjectUpdate } from '../lib/use-project-update.js';
import { ProjectValueFact } from './ProjectValueFact.js';

type Mode = 'automatic' | 'manual';

interface ValueDraft {
  mode: Mode;
  amount: string;
  currency: string;
}

const MODES: readonly Mode[] = ['automatic', 'manual'];

const amountWrong = (draft: ValueDraft): boolean => normaliseAmount(draft.amount) === null;
const currencyWrong = (draft: ValueDraft): boolean => !/^[A-Z]{3}$/.test(draft.currency.trim().toUpperCase());

/** The typed pair as the API takes it, or `null` while either half is not one. */
function typedValue(draft: ValueDraft): ProjectValue | null {
  const amount = normaliseAmount(draft.amount);
  const currency = draft.currency.trim().toUpperCase();
  return amount !== null && /^[A-Z]{3}$/.test(currency) ? { amount, currency } : null;
}

export interface ProjectValueEditProps {
  project: ProjectDetail;
  onChange: (next: ProjectDetail) => void;
  /** The reader may write the Project and it is not merged into another one. */
  canEdit: boolean;
  /**
   * Automatic values were turned off while the editor was open: the Project has been read again,
   * so this editor goes away, and the page says why with `message` (FR-023).
   */
  onAutomaticValuesOff?: (message: string) => void;
  className?: string;
}

/**
 * The value of a Project while automatic values are on, edited where it is shown
 * (`specs/223-project-value-and-parties/` FR-019, FR-020; `contracts/admin-surfaces.md` §4).
 *
 * Read, it is {@link ProjectValueFact}. A writer's pencil opens two choices, *Automatic* and
 * *Entered by hand*; the second takes an amount and a currency, prefilled with the manual value
 * the Project keeps. Before *Save* a sentence says what will be in effect: the typed amount, or
 * the computed value under the same reading rules as the header (unavailable stays unavailable
 * and names nothing) — and, going back to automatic, that the amount entered is kept. Saving
 * sends the explicit choice, `valueOverride`, with the `version` on screen; another editor's
 * save first is the shared conflict of every inline fact (`useProjectUpdate`).
 *
 * Rendered only while the answer carries `valueDetail`, that is while automatic values are on:
 * with them off the value is where it always was, and nothing here is drawn.
 */
export function ProjectValueEdit({
  project,
  onChange,
  canEdit,
  onAutomaticValuesOff,
  className,
}: ProjectValueEditProps): ReactNode {
  const t = useTranslation('projects');
  const base = useId();
  const update = useProjectUpdate(project, onChange);
  const manual = project.valueDetail?.manual ?? null;
  const computed = project.valueDetail?.computed ?? null;
  const overridden = project.valueBasis?.origin === 'manual';

  const initial = (): ValueDraft => ({
    mode: overridden ? 'manual' : 'automatic',
    amount: manual?.amount ?? '',
    currency: manual?.currency ?? '',
  });

  const preview = (draft: ValueDraft): ReactNode => {
    if (draft.mode === 'manual') {
      const typed = typedValue(draft);
      return (
        <p>
          {typed
            ? t('value.edit.preview.manual', { value: valueLabel(typed) })
            : t('value.edit.preview.manualIncomplete')}
        </p>
      );
    }
    let effect: string;
    if (computed === null || computed.unavailable)
      effect = t('value.edit.preview.computedUnavailable');
    else if (computed.value === null) effect = t('value.edit.preview.computedNone');
    else effect = t('value.edit.preview.computed', { value: valueLabel(computed.value) });
    return (
      <>
        <p>{effect}</p>
        {manual ? <p>{t('value.edit.preview.manualKept', { value: valueLabel(manual) })}</p> : null}
      </>
    );
  };

  return (
    <InlineEdit<ValueDraft>
      label={t('field.valueAmount')}
      group
      // The choice the refusal concerns may be gone with it: the sentence holds the focus (§6).
      refusalFocus="message"
      canEdit={canEdit}
      {...(className === undefined ? {} : { className })}
      display={<ProjectValueFact project={project} />}
      initial={initial}
      validate={(draft): string | null => {
        if (draft.mode === 'automatic') return null;
        // Every wrong half is said on the line under the editor; each field is described by its own.
        const wrong = [
          amountWrong(draft) ? t('create.error.value') : null,
          currencyWrong(draft) ? t('create.error.currency') : null,
        ].filter((sentence): sentence is string => sentence !== null);
        return wrong.length > 0 ? wrong.join(' ') : null;
      }}
      unchanged={(draft): boolean => {
        if (draft.mode !== (overridden ? 'manual' : 'automatic')) return false;
        if (draft.mode === 'automatic') return true;
        const typed = typedValue(draft);
        return (
          typed !== null &&
          manual !== null &&
          typed.amount === manual.amount &&
          typed.currency === manual.currency
        );
      }}
      save={async (draft): Promise<void> => {
        const typed = typedValue(draft);
        try {
          await update(
            draft.mode === 'manual' && typed
              ? { valueOverride: true, value: typed }
              : { valueOverride: false },
            t('value.edit.error'),
          );
        } catch (failure) {
          if (failure instanceof AutomaticValuesOffError) onAutomaticValuesOff?.(failure.message);
          throw failure;
        }
      }}
      editor={({ id, labelId, draft, setDraft, busy, errorId, describedBy }): ReactNode => {
        const previewId = `${base}-preview`;
        const described = [previewId, describedBy].filter(Boolean).join(' ');
        // A field is described by what is wrong with it, and only that: with both halves wrong the
        // line under the editor says the two sentences, and each field names its own one.
        const others = describedBy?.split(' ').filter((describing) => describing !== errorId) ?? [];
        const amountErrorId = `${base}-amount-error`;
        const currencyErrorId = `${base}-currency-error`;
        const describedField = (wrongId: string | undefined): string =>
          [previewId, ...others, wrongId].filter(Boolean).join(' ');
        const amountInvalid = errorId !== undefined && amountWrong(draft);
        const currencyInvalid = errorId !== undefined && currencyWrong(draft);
        return (
          <div className="space-y-3">
            <div
              role="radiogroup"
              aria-labelledby={labelId}
              aria-describedby={described}
              className="space-y-1"
            >
              {MODES.map((choice) => {
                const radioId = draft.mode === choice ? id : `${base}-${choice}`;
                return (
                  <label
                    key={choice}
                    htmlFor={radioId}
                    className="flex min-h-11 items-start gap-2 text-sm sm:min-h-9"
                  >
                    <input
                      id={radioId}
                      type="radio"
                      name={`${base}-mode`}
                      value={choice}
                      checked={draft.mode === choice}
                      disabled={busy}
                      className="mt-1 size-4 shrink-0 accent-primary"
                      onChange={(): void => setDraft({ ...draft, mode: choice })}
                    />
                    <span>
                      <span className="block font-medium">{t(`value.edit.mode.${choice}`)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {t(`value.edit.mode.${choice}Hint`)}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            {draft.mode === 'manual' ? (
              <div className="grid max-w-sm grid-cols-2 gap-x-4">
                <div className="space-y-1">
                  <Label htmlFor={`${base}-amount`}>{t('value.edit.amount')}</Label>
                  <Input
                    id={`${base}-amount`}
                    inputMode="decimal"
                    value={draft.amount}
                    disabled={busy}
                    aria-invalid={amountInvalid}
                    aria-describedby={describedField(amountInvalid ? amountErrorId : undefined)}
                    onChange={(event): void => setDraft({ ...draft, amount: event.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`${base}-currency`}>{t('field.valueCurrency')}</Label>
                  <Input
                    id={`${base}-currency`}
                    value={draft.currency}
                    maxLength={3}
                    autoCapitalize="characters"
                    className="uppercase"
                    disabled={busy}
                    aria-invalid={currencyInvalid}
                    aria-describedby={describedField(currencyInvalid ? currencyErrorId : undefined)}
                    onChange={(event): void => setDraft({ ...draft, currency: event.target.value })}
                  />
                </div>
              </div>
            ) : null}
            {/* What each field is described by; the line under the editor shows the same sentences. */}
            {amountInvalid ? (
              <span id={amountErrorId} hidden>
                {t('create.error.value')}
              </span>
            ) : null}
            {currencyInvalid ? (
              <span id={currencyErrorId} hidden>
                {t('create.error.currency')}
              </span>
            ) : null}
            <div
              id={previewId}
              aria-live="polite"
              className="space-y-1 text-sm text-muted-foreground"
            >
              {preview(draft)}
            </div>
          </div>
        );
      }}
    />
  );
}
