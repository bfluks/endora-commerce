import { OptionalProps } from '@mikro-orm/core';
import { Entity, Index, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import { TransitivelyScoped } from '@endora-commerce/platform/tenancy';
import { randomUUID } from 'crypto';
import type { CrmQuoteTriggerOutcomeKind } from './crm-quote-trigger-outcome.entity.js';

/**
 * What one occurrence of a change trigger did to a quote's Opportunity
 * (`specs/225-quote-decline-reasons/` data-model.md §4, research R-13): `occurrence` is the
 * quote's change request number. At most one settled row per trigger and occurrence — a partial
 * unique index on `(opportunity_id, trigger_code, occurrence) where outcome <> 'skipped'`.
 *
 * Its own table so that `crm_quote_trigger_outcomes` and the `on conflict` of the release before
 * it stay as they were.
 */
@TransitivelyScoped('CrmOpportunity', 'opportunityId')
@Entity({ tableName: 'crm_quote_change_outcomes' })
@Index({ properties: ['opportunityId', 'occurredAt'] })
export class CrmQuoteChangeOutcome {
  [OptionalProps]?: 'id' | 'targetStatusCode' | 'detail' | 'occurredAt';

  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  @Property({ type: 'uuid' })
  opportunityId!: string;

  /** By value — `quote_requests` owns the quote. */
  @Property({ type: 'uuid' })
  quoteRequestId!: string;

  @Property({ type: 'string', length: 64 })
  triggerCode!: 'change_requested' | 'change_answered';

  @Property({ type: 'integer' })
  occurrence!: number;

  @Property({ type: 'string', length: 64, nullable: true })
  targetStatusCode?: string | null;

  @Property({ type: 'string', length: 16 })
  outcome!: CrmQuoteTriggerOutcomeKind;

  /** The refusal code, set exactly when `skipped`. */
  @Property({ type: 'string', length: 64, nullable: true })
  detail?: string | null;

  @Property({ type: 'datetime' })
  occurredAt: Date = new Date();
}
