import type { FastifyInstance } from 'fastify';
import {
  AssignOpportunityRequestSchema,
  reassignmentResultSchema,
  recordSelectionAssignRequestSchema,
} from '@endora-commerce/contracts';
import type { RequireAdminFactory } from '@endora-commerce/platform/kernel';
import type { OpportunityAssignmentService } from '../services/opportunity-assignment-service.js';
import type { OpportunityBulkAssignService } from '../services/opportunity-bulk-assign-service.js';
import type { OpportunityService } from '../services/opportunity-service.js';

export interface AssignmentRoutesDeps {
  assignmentService: OpportunityAssignmentService;
  bulkAssignService: Pick<OpportunityBulkAssignService, 'assign'>;
  opportunityService: OpportunityService;
  requireAdmin: RequireAdminFactory;
}

/**
 * Who holds an Opportunity
 * (`specs/143-crm-sales-opportunities/contracts/admin-api.md` §5).
 */
export async function registerCrmAssignmentRoutes(
  app: FastifyInstance,
  deps: AssignmentRoutesDeps,
): Promise<void> {
  // `specs/228-bulk-owner-reassignment/` (`contracts/admin-api.md` §1) — the ticked Opportunities of
  // one page to one person, per record and answered at once (`opportunity-bulk-assign-service.ts`).
  // Under the single assignment's own gate (FR-028). The static `bulk` segment outranks `:id`.
  app.post(
    '/api/v1/admin/crm/opportunities/bulk/assign',
    { preHandler: deps.requireAdmin('crm:write'), schema: { body: recordSelectionAssignRequestSchema } },
    async (request) => {
      const body = recordSelectionAssignRequestSchema.parse(request.body);
      return { data: reassignmentResultSchema.parse(await deps.bulkAssignService.assign(body)) };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/crm/opportunities/:id/assign',
    { preHandler: deps.requireAdmin('crm:write'), schema: { body: AssignOpportunityRequestSchema } },
    async (request) => {
      const body = AssignOpportunityRequestSchema.parse(request.body);
      await deps.assignmentService.assign(request.params.id, body.adminUserId);
      return { data: await deps.opportunityService.get(request.params.id) };
    },
  );
}
