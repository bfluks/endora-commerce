import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, ImageOff } from 'lucide-react';
import type { QuoteLineCatalogEntry } from '@endora-commerce/contracts';
import { cn, toAbsoluteAssetUrl, useAuth } from '@endora-commerce/admin-kit/lib';
import { TableCell } from '@endora-commerce/admin-kit/ui';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';

/**
 * `specs/208-quote-line-editing/` (FR-005, FR-007, FR-009, FR-010; contracts/admin-ui.md §2a) — the
 * first cell of a quote line: a 40 px thumbnail (or a placeholder), the name, the variant, the
 * product code, and a link to the product's admin page, opening in a new tab.
 *
 * The link shows only to an admin holding `catalog:read`, and only when the line catalogue answered
 * the product as existing. A deleted product and a line hidden from the admin arrive as the same
 * neutral entry (`exists: false`): placeholder, no code, no link, the stored name. While the
 * catalogue has not answered (`entry` `null`), the line shows the same way, so a failed read never
 * hides a line.
 *
 * The cell is sticky on the left of a horizontally scrolling table. Used by the read view, the
 * *Modify* editor and the create screen: `label` replaces the name (e.g. a product picker on an
 * editable line) and `children` go under it (markers, notes, refusals).
 */
export interface LineIdentityCellProps {
  readonly productId: string;
  /** The line's stored (or picked) product name: shown, and names the link. */
  readonly name: string;
  readonly variantLabel?: string | null | undefined;
  /** The line catalogue's entry; `null` while not answered. */
  readonly entry: QuoteLineCatalogEntry | null;
  /** Replaces the name, e.g. a product picker on an editable line. */
  readonly label?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

export function LineIdentityCell(props: LineIdentityCellProps): ReactNode {
  const t = useTranslation('quote_requests');
  const { hasPermission } = useAuth();
  const { entry } = props;
  const exists = entry?.exists === true;
  const thumbnail = exists && entry.thumbnailUrl ? toAbsoluteAssetUrl(entry.thumbnailUrl) : null;
  const sku = exists ? entry.sku : null;
  const linked = exists && hasPermission('catalog:read') && props.productId.length > 0;
  return (
    <TableCell className={cn('sticky left-0 z-10 min-w-[14rem] bg-background', props.className)} data-line-identity="">
      <div className="flex items-start gap-3">
        {thumbnail ? (
          <img
            src={thumbnail}
            alt=""
            loading="lazy"
            width={40}
            height={40}
            className="size-10 shrink-0 rounded border border-border object-cover"
          />
        ) : (
          <span
            className="flex size-10 shrink-0 items-center justify-center rounded border border-border bg-muted text-muted-foreground"
            title={t('quoteLines.identity.noImage')}
            data-thumbnail-placeholder=""
          >
            <ImageOff className="size-4" aria-hidden="true" />
          </span>
        )}
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-start gap-1">
            {props.label ?? (
              <span>
                <strong>{props.name}</strong>
                {props.variantLabel ? <small> ({props.variantLabel})</small> : null}
              </span>
            )}
            {linked ? (
              <Link
                to={`/catalog/products/${encodeURIComponent(props.productId)}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('quoteLines.identity.openProduct', { name: props.name })}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
          {sku ? (
            <div className="text-xs text-muted-foreground">
              {t('quoteLines.identity.productCode')}: <span className="font-mono">{sku}</span>
            </div>
          ) : null}
          {props.children}
        </div>
      </div>
    </TableCell>
  );
}
