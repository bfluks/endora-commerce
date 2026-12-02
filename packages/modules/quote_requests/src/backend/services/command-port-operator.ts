import type { CommandActor } from '@endora-commerce/platform/commands';
import type { QuoteRequestOperator } from '../commands/quote-request-admin-commands.js';

/**
 * Issue #1824 and spec 193 (security review 3a, WARN 3) — the operator `quoteRequestCommandPort`
 * writes as, from the ambient Command actor: the administrator (an impersonating one included)
 * with the label the admin routes show, else the named system — a worker under `withSystemScope`
 * or an API key. An administrator's context with no id throws: it would otherwise reach the
 * operator's line check as the system scope and quote lines outside the administrator's category.
 */
export async function commandPortOperator(
  actor: Pick<CommandActor, 'kind' | 'actorAdminUserId'>,
  roleLabelOf: (adminUserId: string) => Promise<string | null>,
): Promise<QuoteRequestOperator> {
  const adminUserId = actor.actorAdminUserId;
  if (adminUserId !== null) return { kind: 'admin', adminUserId, roleLabel: await roleLabelOf(adminUserId) };
  if (actor.kind === 'admin') {
    throw new Error('quote_requests: quoteRequestCommandPort was called by an administrator with no id, so the operator cannot be named.');
  }
  return { kind: 'system', adminUserId: null, roleLabel: 'System' };
}
