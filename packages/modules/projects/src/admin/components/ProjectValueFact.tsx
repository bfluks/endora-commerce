import { useId, type ReactNode } from 'react';
import type { ProjectDetail, ProjectValueDetail } from '@endora-commerce/contracts';
import { HelpTip } from '@endora-commerce/admin-kit/ui';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { valueLabel } from '../lib/labels.js';

/**
 * How many orders left out for their currency are named in the header. Twenty would fill a
 * phone's screen and bury what follows, so past this the rest are counted, not named; every
 * one stays marked in *Linked records*.
 */
const LEFT_OUT_NAMED = 3;

/**
 * The left-out orders in one sentence. The count follows a label, as everywhere in this module,
 * so no language needs a plural form of its own and a screen reader reads a plain number.
 */
function leftOutSentence(
  leftOut: ProjectValueDetail['computed']['leftOut'],
  t: ReturnType<typeof useTranslation>,
): string {
  const orders = leftOut
    .slice(0, LEFT_OUT_NAMED)
    .map((record) => `${record.number} (${record.currency})`)
    .join(', ');
  const more = leftOut.length - LEFT_OUT_NAMED;
  return more > 0 ? t('value.leftOutMore', { orders, count: more }) : t('value.leftOut', { orders });
}

/** A quiet "·" between two parts of the fact. */
function Separator(): ReactNode {
  return (
    <span aria-hidden="true" className="px-1.5">
      ·
    </span>
  );
}

export interface ProjectValueFactProps {
  project: Pick<ProjectDetail, 'value' | 'valueBasis' | 'valueDetail'>;
}

/**
 * The value in the header of a Project's screen (`specs/223-project-value-and-parties/`
 * FR-010, FR-014; `contracts/admin-surfaces.md` §4).
 *
 * **While automatic values are off the answer carries neither `valueBasis` nor `valueDetail`**,
 * and the fact is what it always was: the value, or *No value*. The setting itself is never read
 * here: the answer says what is in effect.
 *
 * While they are on, it says the value in effect and where it comes from — *From orders*, *From
 * a quote* (with *Partially agreed* or *Not yet agreed*, worded as on the quote's link), or
 * *Entered by hand*, then the current computed value beside it (FR-020) — and names the counting
 * orders left out for their currency. *Unavailable*
 * is a word of its own, never the dash of *No value*, with a hint that says why in general terms
 * only: it is true whatever made the value unavailable (permission, reach, a hidden quote, Quote
 * Requests switched off, a recalculation pending) and names no record. A manual value that is
 * kept but not in effect is shown as such (FR-004), so an amount typed on *New project* is not
 * taken for one that was lost.
 */
export function ProjectValueFact({ project }: ProjectValueFactProps): ReactNode {
  const t = useTranslation('projects');
  const subjectId = useId();
  const detail = project.valueDetail;
  const basis = project.valueBasis;

  if (!detail || !basis) {
    return (
      <span className="tabular-nums">
        {project.value ? valueLabel(project.value) : t('detail.noValue')}
      </span>
    );
  }

  const { computed, manual } = detail;

  if (basis.origin === 'manual') {
    // FR-020: the current computed value beside an override, under the same reading rules —
    // unavailable stays unavailable and says nothing about the records.
    let beside: string;
    if (computed.unavailable) beside = t('value.computedBesideUnavailable');
    else if (computed.value === null) beside = t('value.computedBesideNone');
    else beside = t('value.computedBeside', { value: valueLabel(computed.value) });
    return (
      <span className="[overflow-wrap:anywhere]">
        <span className="tabular-nums">
          {project.value ? valueLabel(project.value) : t('detail.noValue')}
        </span>
        <Separator />
        <span>{t('value.origin.manual')}</span>
        <Separator />
        <span className="tabular-nums">{beside}</span>
      </span>
    );
  }

  const kept = manual ? (
    <>
      <Separator />
      <span className="tabular-nums">{t('value.manualKept', { value: valueLabel(manual) })}</span>
    </>
  ) : null;

  if (computed.unavailable) {
    return (
      <span className="[overflow-wrap:anywhere]">
        <span id={subjectId}>{t('value.unavailable')}</span>
        {/* Positioned by the value's line, not by the button: near a narrow screen's right edge the panel would run off it. */}
        <HelpTip subjectId={subjectId} className="static ml-1.5 align-middle">
          {t('value.unavailableHint')}
        </HelpTip>
        {kept}
      </span>
    );
  }

  if (computed.value === null) {
    return (
      <span className="[overflow-wrap:anywhere]">
        <span>{t('detail.noValue')}</span>
        {kept}
      </span>
    );
  }

  const agreement =
    computed.source === 'quote' && computed.agreement && computed.agreement !== 'agreed'
      ? t(computed.agreement === 'partial' ? 'links.partiallyAgreed' : 'links.notYetAgreed')
      : null;
  return (
    <span className="[overflow-wrap:anywhere]">
      <span className="tabular-nums">{valueLabel(computed.value)}</span>
      {computed.source ? (
        <>
          <Separator />
          <span>
            {t(computed.source === 'orders' ? 'value.origin.orders' : 'value.origin.quote')}
          </span>
        </>
      ) : null}
      {agreement ? (
        <>
          <Separator />
          <span>{agreement}</span>
        </>
      ) : null}
      {computed.leftOut.length > 0 ? (
        <>
          <Separator />
          <span>{leftOutSentence(computed.leftOut, t)}</span>
        </>
      ) : null}
      {kept}
    </span>
  );
}
