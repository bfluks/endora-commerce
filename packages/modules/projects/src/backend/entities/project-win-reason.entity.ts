import { OptionalProps } from '@mikro-orm/core';
import { Entity, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';
import { GlobalEntity } from '@endora-commerce/platform/tenancy';
import { randomUUID } from 'crypto';

/**
 * A win reason — why a Project was completed: *Best price*, *Fast delivery*, …
 * (`specs/223-project-value-and-parties/` FR-036, data-model §5). Once one is
 * active, completing a Project names at least one (FR-038).
 *
 * Platform-wide configuration, in the shape of {@link ProjectLossReason}. The
 * platform seeds none, so `isSystem` is always `false`. An archived reason
 * stays on the Projects completed for it and is no longer offered.
 */
@GlobalEntity()
@Entity({ tableName: 'project_win_reasons' })
export class ProjectWinReason {
  [OptionalProps]?: 'id' | 'name' | 'isSystem' | 'archivedAt' | 'createdAt' | 'updatedAt';

  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  /** The slug of the default name when the reason was added; immutable. */
  @Property({ type: 'text' })
  @Unique()
  code!: string;

  /** Names per translation language, e.g. `{ en: 'Best price', pl: 'Najlepsza cena', de: 'Bester Preis' }`, read with `pickOperatorText`. */
  @Property({ type: 'json' })
  name: Record<string, string> = {};

  /** Fallback when the reader's language is missing from `name`. */
  @Property({ type: 'text' })
  defaultName!: string;

  @Property({ type: 'boolean' })
  isSystem: boolean = false;

  @Property({ type: 'datetime', nullable: true })
  archivedAt?: Date | null;

  @Property({ type: 'integer' })
  position!: number;

  @Property({ type: 'datetime', onCreate: () => new Date() })
  createdAt: Date = new Date();

  @Property({ type: 'datetime', onUpdate: () => new Date() })
  updatedAt: Date = new Date();
}
