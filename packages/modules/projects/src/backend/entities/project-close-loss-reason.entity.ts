import { Entity, PrimaryKey } from '@mikro-orm/decorators/legacy';
import { RuleScoped } from '@endora-commerce/platform/tenancy';

/**
 * A loss reason a closed Project was closed for (`specs/223-project-value-and-parties/`
 * FR-037, data-model §5): one row per reason, keyed by the pair. Written
 * only by the close, which replaces the Project's rows; the trigger
 * `projects_reopen_clears_close_reasons` deletes them when the Project is
 * reopened. Read only through `ProjectAccess`, and only for a Project in state
 * `lost`, united with `projects.loss_reason_id`.
 */
@RuleScoped()
@Entity({ tableName: 'project_close_loss_reasons' })
export class ProjectCloseLossReason {
  @PrimaryKey({ type: 'uuid' })
  projectId!: string;

  @PrimaryKey({ type: 'uuid' })
  lossReasonId!: string;
}
