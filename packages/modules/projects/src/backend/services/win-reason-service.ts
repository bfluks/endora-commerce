import type { EntityManager } from '@mikro-orm/postgresql';
import { ProjectWinReason } from '../entities/project-win-reason.entity.js';
import { DictionaryService, type DictionaryServiceDeps } from './dictionary-service.js';

/**
 * Win reasons (`specs/223-project-value-and-parties/` FR-036): why a Project
 * was completed. The list starts empty; every row is the operator's. Once one
 * is active, completing a Project names at least one (FR-038,
 * `move-service.ts`).
 *
 * A reason is **in use** while a completed Project holds it. The join table
 * has a foreign key (`on delete restrict`), so a delete the question misses
 * is still refused, and answered "in use" (`dictionary-service.ts`).
 */
export async function winReasonInUse(em: EntityManager, id: string): Promise<boolean> {
  const [row] = (await em.execute(
    `select exists (select 1 from "project_close_win_reasons" where "win_reason_id" = ?) as "used"`,
    [id],
  )) as [{ used: boolean }];
  return row.used;
}

export function createWinReasonService(deps: DictionaryServiceDeps): DictionaryService {
  return new DictionaryService(deps, {
    entity: ProjectWinReason,
    table: 'project_win_reasons',
    objectType: 'project_win_reason',
    actionPrefix: 'projects.win_reason',
    fallbackCode: 'reason',
    inUse: winReasonInUse,
  });
}
