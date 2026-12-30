import type { FastifyInstance } from 'fastify';
import {
  reassignmentResultSchema,
  recordSelectionHoldersRequestSchema,
  recordSelectionHoldersSchema,
  recordSelectionReplaceRequestSchema,
} from '@endora-commerce/contracts';
import type { RequireAdminFactory } from '@endora-commerce/platform/kernel';
import type { ProjectBulkService } from '../services/project-bulk-service.js';

export interface ProjectBulkRoutesDeps {
  projectBulkService: Pick<ProjectBulkService, 'replace' | 'holders'>;
  requireAdmin: RequireAdminFactory;
}

/**
 * `specs/228-bulk-owner-reassignment/` (`contracts/admin-api.md` §1.2, §1.3) — the selection action
 * on the Projects list: replace the ticked Members of the ticked Projects with one person, per
 * record and answered at once, and the present Members of the selection for its dialog. Both are
 * under the gate a hand-saved set of Members has, `projects:write` (FR-028). The static `bulk`
 * segment outranks `projects/:id`.
 */
export async function registerProjectBulkRoutes(app: FastifyInstance, deps: ProjectBulkRoutesDeps): Promise<void> {
  const { requireAdmin, projectBulkService: bulk } = deps;

  app.post(
    '/api/v1/admin/projects/bulk/members/replace',
    { preHandler: requireAdmin('projects:write'), schema: { body: recordSelectionReplaceRequestSchema } },
    async (request) => {
      const body = recordSelectionReplaceRequestSchema.parse(request.body);
      return { data: reassignmentResultSchema.parse(await bulk.replace(body)) };
    },
  );

  app.post(
    '/api/v1/admin/projects/bulk/members/holders',
    { preHandler: requireAdmin('projects:write'), schema: { body: recordSelectionHoldersRequestSchema } },
    async (request) => {
      const body = recordSelectionHoldersRequestSchema.parse(request.body);
      return { data: recordSelectionHoldersSchema.parse(await bulk.holders(body.ids)) };
    },
  );
}
