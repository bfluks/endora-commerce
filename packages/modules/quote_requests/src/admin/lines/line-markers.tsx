import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { lineAmountHalfUp } from '@endora-commerce/contracts';
import { Badge } from '@endora-commerce/admin-kit/ui';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { referencePriceOf, type ReferenceView } from '../reference-view.js';

/**
 * What a quote line shows beside its figures, shared by the read view (`QuoteLinesReadTable`) and the
 * *Modify* editor. Moved out of `RfqDetail.tsx` unchanged when the read table moved
 * (`specs/208-quote-line-editing/` T068).
 */

/** Feature 155 — the server's below-minimum verdict on a line; informs only. */
export interface MinimumWarning {
  kind: 'pieces' | 'packaging_unit';
  minimum: number;
  packagingUnitName?: string;
}

/** `specs/202-product-visibility-rules/` Q3 — a marked line with no agreed price above 0. */
export function showsNoFixedPrice(marked: boolean, agreed: number | null): boolean {
  return marked && !(agreed !== null && agreed > 0);
}

/** A line's reference total, or `null` when the screen shows no reference for it. */
export function referenceTotalOf(view: ReferenceView, quantity: number): number | null {
  const price = referencePriceOf(view);
  // The line value, rounded once (§10.18).
  return price !== null ? Number(lineAmountHalfUp(price.amount, quantity)) : null;
}

/**
 * Feature 155 (FR-030, US4 #15) — "Below minimum (10 pcs)" / "(2 × Pallet)" on a
 * line the admin read flags. Text plus icon, never colour alone (WCAG 1.4.1);
 * amber `warning`, not `destructive`, because it informs and blocks nothing —
 * a sales representative may set a line below the minimum on purpose (FR-012).
 * It is the server's verdict on the saved revision (product totals across the
 * request's lines), so the Modify tab shows it on a kept line only and does not
 * recompute it while the operator types.
 */
export function MinimumWarningBadge(props: {
  warning: MinimumWarning | null | undefined;
  packagingUnitName?: string | null | undefined;
  id?: string;
}): ReactNode {
  const t = useTranslation('core');
  const { warning } = props;
  if (!warning) return null;
  const unitName = warning.packagingUnitName ?? props.packagingUnitName ?? null;
  const label =
    warning.kind === 'pieces'
      ? t('rfq.detail.minimum.pieces', { minimum: warning.minimum })
      : unitName
        ? t('rfq.detail.minimum.packagingUnit', { minimum: warning.minimum, packagingUnitName: unitName })
        : t('rfq.detail.minimum.packagingUnitUnnamed', { minimum: warning.minimum });
  return (
    <Badge id={props.id} variant="warning" className="mt-1 gap-1">
      <AlertTriangle className="size-3" aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}
