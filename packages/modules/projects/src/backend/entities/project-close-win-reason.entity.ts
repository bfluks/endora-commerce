import { Entity, PrimaryKey } from '@mikro-orm/decorators/legacy';
import { RuleScoped } from '@endora-commerce/platform/tenancy';

/**
 * A win reason a closed Project was closed for (`specs/223-project-value-and-parties/`
 * FR-038, data-model §5): one row per reason, keyed by the pair. Written
 * only by the close, which replaces the Project's rows; the trigger
 * `projects_reopen_clears_close_reasons` deletes them when the Project is
 * reopened. Read only through `ProjectAccess`, and only for a Project in state
 * `completed`.
 */
@RuleScoped()
@Entity({ tableName: 'project_close_win_reasons' })
export class ProjectCloseWinReason {
  @PrimaryKey({ type: 'uuid' })
  projectId!: string;

  @PrimaryKey({ type: 'uuid' })
  winReasonId!: string;
}
