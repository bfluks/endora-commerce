import type { FastifyInstance } from 'fastify';
import {
  reassignmentResultSchema,
  recordHoldersSchema,
  recordSelectionHoldersRequestSchema,
  recordSelectionReplaceRequestSchema,
} from '@endora-commerce/contracts';
import type { RequireAdminFactory } from '@endora-commerce/platform/kernel';
import type { TaskBulkService } from '../services/task-bulk-service.js';

export interface TaskBulkRoutesDeps {
  bulkService: Pick<TaskBulkService, 'replace' | 'holders'>;
  requireAdmin: RequireAdminFactory;
}

const API = '/api/v1/admin/tasks/bulk/assignees';

/**
 * `specs/228-bulk-owner-reassignment/` (`contracts/admin-api.md` §1.2, §1.3) — the selection action
 * on Tasks: who holds the ticked Tasks now, and replacing the people ticked there with one person.
 * Both are `tasks:write`'s, the gate of a change of assignees by hand (FR-028); a Task the caller
 * may not see is never named. The static `bulk` segment is matched before `/:id`.
 */
export async function registerTaskBulkRoutes(app: FastifyInstance, deps: TaskBulkRoutesDeps): Promise<void> {
  const { requireAdmin, bulkService } = deps;

  app.post(
    `${API}/holders`,
    { preHandler: requireAdmin('tasks:write'), schema: { body: recordSelectionHoldersRequestSchema } },
    async (request) => {
      const body = recordSelectionHoldersRequestSchema.parse(request.body);
      return { data: recordHoldersSchema.parse(await bulkService.holders(body, await request.responseLanguage())) };
    },
  );

  app.post(
    `${API}/replace`,
    { preHandler: requireAdmin('tasks:write'), schema: { body: recordSelectionReplaceRequestSchema } },
    async (request) => {
      const body = recordSelectionReplaceRequestSchema.parse(request.body);
      return { data: reassignmentResultSchema.parse(await bulkService.replace(body)) };
    },
  );
}
