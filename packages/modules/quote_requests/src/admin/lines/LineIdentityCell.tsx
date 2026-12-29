import { memo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, ImageOff } from 'lucide-react';
import type { QuoteLineCatalogEntry } from '@endora-commerce/contracts';
import { cn, toAbsoluteAssetUrl, useAuth } from '@endora-commerce/admin-kit/lib';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { STICKY_START_CELL } from './sticky-columns.js';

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
 * The cell is the row's header (`<th scope="row">`): a screen reader names every figure of the row
 * by it. It is sticky on the left of a horizontally scrolling table (`sticky-columns.ts`), and below
 * `md` narrower, so a phone keeps room for the figures. A thumbnail that fails to load falls back to
 * the placeholder. The link's name carries the variant, so two lines of one product differ. Used by the read view, the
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
  /** Before the thumbnail, e.g. an editor's drag handle. */
  readonly leading?: ReactNode;
  /**
   * Under the thumbnail and the name, at the cell's full width, e.g. a product picker that would
   * show only a few characters beside the thumbnail.
   */
  readonly below?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string;
}

export function LineIdentityCell(props: LineIdentityCellProps): ReactNode {
  const t = useTranslation('quote_requests');
  const { hasPermission } = useAuth();
  const { entry } = props;
  const exists = entry?.exists === true;
  const source = exists && entry.thumbnailUrl ? toAbsoluteAssetUrl(entry.thumbnailUrl) : null;
  const linkName = props.variantLabel ? `${props.name} (${props.variantLabel})` : props.name;
  const sku = exists ? entry.sku : null;
  const linked = exists && hasPermission('catalog:read') && props.productId.length > 0;
  return (
    <th
      scope="row"
      className={cn(
        'w-36 min-w-36 p-2 text-left align-middle font-normal [overflow-wrap:anywhere] md:w-auto md:min-w-[14rem]',
        STICKY_START_CELL,
        props.className,
      )}
      data-line-identity=""
    >
      {/* Below `md` the thumbnail (and handle) sit above the name, which gets the cell's whole width. */}
      <div className="flex max-w-[24rem] flex-col items-start gap-1 [overflow-wrap:anywhere] md:flex-row md:gap-3">
        <div className="flex shrink-0 items-center gap-1">
        {props.leading}
        <IdentityThumbnail source={source} noImage={t('quoteLines.identity.noImage')} />
        </div>
        <div className="w-full min-w-0 space-y-0.5 md:w-auto md:flex-1">
          <div className="flex items-start gap-1">
            {props.label ?? (
              <span>
                <strong>{props.name}</strong>
                {props.variantLabel ? <small> ({props.variantLabel})</small> : null}
              </span>
            )}
            {linked ? <IdentityLink productId={props.productId} label={t('quoteLines.identity.openProduct', { name: linkName })} /> : null}
          </div>
          {sku ? (
            <div className="text-xs text-muted-foreground">
              {t('quoteLines.identity.productCode')}: <span className="font-mono">{sku}</span>
            </div>
          ) : null}
          {props.children}
        </div>
      </div>
      {props.below !== undefined ? <div className="mt-1 w-full min-w-0">{props.below}</div> : null}
    </th>
  );
}

/**
 * The thumbnail, or the placeholder when there is none or it fails to load. Memoised with the link
 * below: an editor redraws every line's cell shell on each keystroke (its drag handle and menu are
 * drawn anew), and these two parts then stay as they are (issue #3700 with spec 208's rows).
 */
const IdentityThumbnail = memo(function IdentityThumbnail({ source, noImage }: { source: string | null; noImage: string }): ReactNode {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const thumbnail = source !== null && source !== failedSource ? source : null;
  return thumbnail ? (
    <img
      src={thumbnail}
      alt=""
      loading="lazy"
      width={40}
      height={40}
      onError={() => setFailedSource(source)}
      className="size-8 shrink-0 rounded border border-border object-cover md:size-10"
    />
  ) : (
    <span
      className="flex size-8 shrink-0 items-center justify-center rounded border border-border bg-muted text-muted-foreground md:size-10"
      title={noImage}
      data-thumbnail-placeholder=""
    >
      <ImageOff className="size-4" aria-hidden="true" />
    </span>
  );
});

/** The link to the product's admin page, in a new tab; named with the line's variant. */
const IdentityLink = memo(function IdentityLink({ productId, label }: { productId: string; label: string }): ReactNode {
  return (
    <Link
      to={`/catalog/products/${encodeURIComponent(productId)}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </Link>
  );
});

/**
 * An editor line's drag handle with its menu (`LineGroupsEditor`'s `moveMenu`: *Move up* / *Move
 * down*, *Move to group*) under it, for `LineIdentityCell`'s `leading`: one narrow column, so the
 * menu widens neither the identity cell nor the sticky actions column (contracts/admin-ui.md §2a).
 */
export function LineMoveControls({ handle, menu }: { handle: ReactNode; menu: ReactNode }): ReactNode {
  if (!handle && !menu) return null;
  return (
    <div className="flex flex-col items-center" data-line-move-controls="">
      {handle}
      {menu}
    </div>
  );
}
