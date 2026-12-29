import type { EntityManager } from '@mikro-orm/postgresql';
import { RFQ_SUPERSEDED_EVENT } from '@endora-commerce/contracts';
import type { PlatformLogger } from '@endora-commerce/platform/kernel';

/**
 * The announced changes after which a Project's computed value may differ
 * (`specs/223-project-value-and-parties/` research R-2, contracts/ports-and-events.md §1).
 *
 * **An event payload is a hint, never data**: a subscriber takes the record's id from it and
 * raises the counter of the Project the record is linked to — one statement that reads nothing
 * back, opens no scope, and touches no row when the record is linked nowhere. It runs whatever the
 * setting, so a change made while automatic values are off is due the moment they are turned on.
 * A failure is logged with the full error and swallowed: the emitter's write has committed, and
 * the hourly check finds what a lost raise missed.
 *
 * Contracts name no constant for three of the quote events (`rfq.approved.v1`, `rfq.canceled.v1`,
 * `rfq.modified.v1`, string literals at their emitters), so they are written here, as `crm` does;
 * `quote_requests` is not touched. A quote closed as *Superseded* has ended (FR-005), so its event
 * is one of them, under the constant contracts give it.
 */

/** A quote's amount, status or agreement may have changed. */
export const PROJECT_VALUE_QUOTE_EVENTS = [
  'rfq.modified.v1',
  'rfq.approved.v1',
  'rfq.canceled.v1',
  'rfq.expired.v1',
  RFQ_SUPERSEDED_EVENT,
] as const;
/** A quote's contact, branch or payer changed; only a new branch moves the value (FR-007a). */
export const PROJECT_VALUE_QUOTE_PARTIES_EVENT = 'rfq.parties_changed.v1';
export const PROJECT_VALUE_ORDER_STATUS_EVENT = 'order.status_changed.v1';
/** A completed Organization merge: the survivor's Projects are looked at once more. */
export const PROJECT_VALUE_ORGANIZATION_MERGED_EVENT = 'organization.merged.v1';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function readUuid(payload: unknown, key: string): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && UUID.test(value) ? value : null;
}

export interface ProjectValueEventsDeps {
  emFactory: () => EntityManager;
  log: Pick<PlatformLogger, 'error'>;
}

export class ProjectValueEvents {
  constructor(private readonly deps: ProjectValueEventsDeps) {}

  onOrderStatusChanged(payload: unknown): Promise<void> {
    return this.#raiseForRecord('order', readUuid(payload, 'orderId'));
  }

  onQuoteChanged(payload: unknown): Promise<void> {
    return this.#raiseForRecord('quote_request', readUuid(payload, 'rfqId'));
  }

  onQuotePartiesChanged(payload: unknown): Promise<void> {
    const changed = typeof payload === 'object' && payload !== null ? (payload as { changed?: unknown }).changed : undefined;
    if (!Array.isArray(changed) || !changed.includes('branch')) return Promise.resolve();
    return this.#raiseForRecord('quote_request', readUuid(payload, 'rfqId'));
  }

  async onOrganizationMerged(payload: unknown): Promise<void> {
    const organizationId = readUuid(payload, 'organizationId');
    if (organizationId === null) return;
    try {
      // command-coverage-ignore: bookkeeping that a figure may be out of date, raised by a subscriber after the merge committed — no business state, no audit (research R-2).
      await this.deps.emFactory().execute(
        `with "held" as (
           select "id" from "projects"
            where "id" in (select "project_id" from "project_organizations" where "organization_id" = ?)
            order by "id" for no key update)
         update "projects" p set "value_revision" = p."value_revision" + 1 from "held" where p."id" = "held"."id"`,
        [organizationId],
      );
    } catch (error) {
      this.deps.log.error(
        { organizationId, err: error },
        'projects: marking the projects of a merged Organization for their value failed; the hourly check takes them',
      );
    }
  }

  async #raiseForRecord(kind: 'order' | 'quote_request', recordId: string | null): Promise<void> {
    if (recordId === null) return;
    try {
      // command-coverage-ignore: bookkeeping that a figure may be out of date, raised by a subscriber after the record's write committed — no business state, no audit (research R-2).
      await this.deps.emFactory().execute(
        `update "projects" set "value_revision" = "value_revision" + 1
          where "id" in (select "project_id" from "project_links" where "record_kind" = ? and "record_id" = ?)`,
        [kind, recordId],
      );
    } catch (error) {
      this.deps.log.error(
        { recordKind: kind, recordId, err: error },
        'projects: marking a project for its value failed; the hourly check takes it',
      );
    }
  }
}
