import type { EntityManager } from '@mikro-orm/postgresql';
import type {
  MergeParticipant,
  MergeParticipantPreview,
  MergePreviewInput,
  MergeStepInput,
} from '@endora-commerce/contracts';
import type { CommandBus } from '@endora-commerce/platform/commands';
import {
  makeTaskLinkMergeReassignCommand,
  taskLinkOrganizationMergeCounts,
} from '../commands/task-link-merge-reassign.command.js';

/**
 * The `tasks` participant of an Organization merge (`specs/226-department-tasks/`
 * FR-007, `contracts/ports.md` §4): a Task's links to the loser move to the
 * survivor, without doubles, in the `records` phase, through
 * `task.merge_reassign`.
 *
 * No permission and no presence check: the host's start was the gate, and the
 * runner never calls a participant whose module is off — while `tasks` is off
 * its step is deferred and caught up when it is back.
 */
export interface TasksOrganizationMergeParticipantDeps {
  readonly emFactory: () => EntityManager;
  readonly commandBus: Pick<CommandBus, 'run'>;
}

export const TASKS_ORGANIZATION_MERGE_PARTICIPATION_KEY = 'organization-task-links';

export class TasksOrganizationMergeParticipant implements MergeParticipant<'organization'> {
  readonly host = 'organization' as const;

  constructor(private readonly deps: TasksOrganizationMergeParticipantDeps) {}

  async preview(input: MergePreviewInput): Promise<MergeParticipantPreview> {
    const counts = await taskLinkOrganizationMergeCounts(this.deps.emFactory().fork({ clear: true }), input.loserId);
    return { counts, conflicts: [], warnings: [], refusals: [] };
  }

  async applyBatch(input: MergeStepInput): Promise<{ moved: number }> {
    const { moved } = await this.deps.commandBus.run(makeTaskLinkMergeReassignCommand(input));
    return { moved };
  }
}
