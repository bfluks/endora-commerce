import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { webAddressHref } from '@endora-commerce/contracts';
import { useTranslation } from '../../i18n/useTranslation.js';

export interface WebAddressLinkProps {
  /** A stored custom-field value; drawn as a link only when it is a web address. */
  value: unknown;
  /** What is drawn when `value` is not a web address — nothing when omitted. */
  fallback?: ReactNode;
}

/** The host of an address as it was typed: what sits between `//` and the path, without a port. */
function typedHost(address: string): string {
  const authority = address.slice(address.indexOf('//') + 2).split(/[/?#]/, 1)[0] ?? '';
  return authority.replace(/:\d*$/, '');
}

/**
 * The one place a custom-field value becomes a link
 * (`specs/223-project-value-and-parties/` FR-045, FR-046, research R-9).
 *
 * The value is judged again by `webAddressHref` before it is drawn, so a value
 * stored before its field was marked — `javascript:` included — is never a
 * link: it is `fallback`. The link opens in a new tab with
 * `rel="noopener noreferrer nofollow"`, as `ReferenceText` draws a link, and its
 * accessible name says so. A host typed outside ASCII may look like another
 * one, so the host the browser will visit (its `xn--` form) follows the link.
 *
 * Nothing else builds an `href` from a custom-field value.
 */
export function WebAddressLink({ value, fallback = null }: WebAddressLinkProps): ReactNode {
  const t = useTranslation('core');
  const href = webAddressHref(value);
  if (href === null) return fallback;
  // eslint-disable-next-line no-control-regex -- the test is for any character outside ASCII.
  const visited = /[^\x00-\x7F]/.test(typedHost(href)) ? new URL(href).hostname : null;
  return (
    <span className="min-w-0 break-words [overflow-wrap:anywhere]">
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="rounded-sm text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {href}
        <ExternalLink aria-hidden="true" className="ml-1 inline h-3.5 w-3.5 align-text-bottom" />
        <span className="sr-only"> {t('customFields.webAddress.opensInNewTab')}</span>
      </a>
      {visited !== null ? (
        <span className="ml-1 text-muted-foreground">{t('customFields.webAddress.host', { host: visited })}</span>
      ) : null}
    </span>
  );
}
