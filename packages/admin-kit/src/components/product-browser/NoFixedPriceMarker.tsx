import type { ReactNode } from 'react';
import { cn } from '../../lib/utils.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { Badge } from '../../ui/badge.js';

export interface NoFixedPriceMarkerProps {
  className?: string | undefined;
}

/**
 * `specs/193-product-visibility-rules/` (FR-043) — the "no fixed price" marker: a product a
 * restricted administrator sees only because a "≥ 0" condition of their visibility category is
 * met at price 0. One component for every place it is shown — the product picker, the product
 * browser and a quote line — so it reads and looks the same everywhere (Law of Similarity).
 *
 * The text is fixed and is the owner's (en "no fixed price", pl "brak ustalonej ceny"), from the
 * kit's `core` bundle. It is a neutral **outline** badge: the meaning is carried by the words, not
 * by a colour (WCAG 1.4.1), and the border is a real one, so it stays drawn under forced colours.
 * It is deliberately not amber or red — amber already means Archived on these screens and red an
 * error, and the marker is neither: it never blocks anything. It wraps rather than overflows, so
 * the Polish text fits a 360 px line.
 */
export function NoFixedPriceMarker({ className }: NoFixedPriceMarkerProps): ReactNode {
  const t = useTranslation('core');
  return (
    <Badge variant="outline" data-no-fixed-price="" className={cn('whitespace-normal', className)}>
      {t('productBrowser.marker.noFixedPrice')}
    </Badge>
  );
}
