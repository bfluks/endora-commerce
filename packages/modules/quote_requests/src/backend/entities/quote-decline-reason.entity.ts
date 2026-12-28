import { OptionalProps } from '@mikro-orm/core';
import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';
import { GlobalEntity } from '@endora-commerce/platform/tenancy';
import { randomUUID } from 'crypto';

/**
 * QuoteDeclineReason — `specs/225-quote-decline-reasons/` (data-model §1, research R-02).
 *
 * One entry of the list a customer's decline and an operator's cancel name a reason from. The list
 * is the same for the whole platform (FR-004), so the entity is global: configuration, not an
 * Organization's data. It ships empty; an active entry makes a reason required where a path asks
 * for one (DR-1).
 *
 * - `code` is derived from the default name when the row is added and never changes: quotes,
 *   events and integrations name a reason by it (FR-003, research R-07).
 * - No two rows share a default name, whatever its case and whether one is archived: the
 *   migration's unique index on `lower(default_name)` is not declared here, the service checks it
 *   under the list's advisory lock.
 * - Archived rows stay on the quotes that name them and are no longer offered.
 * - `position` is the order of adding (FR-005): the last one plus 10.
 */
@GlobalEntity()
@Entity({ tableName: 'quote_decline_reasons' })
export class QuoteDeclineReason {
  [OptionalProps]?: 'id' | 'name' | 'archivedAt' | 'createdAt' | 'updatedAt';

  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  /** `^[a-z0-9_]{1,64}$`, set once. */
  @Property({ type: 'text' })
  code!: string;

  /** 1–120 characters, never blank; the name in a language that has none of its own. */
  @Property({ type: 'string', length: 120 })
  defaultName!: string;

  /** Names per language, each 1–120 characters. */
  @Property({ type: 'json' })
  name: Record<string, string> = {};

  @Property({ type: 'integer' })
  position!: number;

  /** `null` = active. */
  @Property({ type: 'datetime', nullable: true })
  archivedAt?: Date | null = null;

  @Property({ type: 'datetime', onCreate: () => new Date() })
  createdAt: Date = new Date();

  @Property({ type: 'datetime', onUpdate: () => new Date() })
  updatedAt: Date = new Date();
}
