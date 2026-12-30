import type { FastifyInstance } from 'fastify';
import { TaskCalendarQuerySchema } from '@endora-commerce/contracts';
import type { RequireAdminFactory } from '@endora-commerce/platform/kernel';
import type { TaskCalendarService } from '../services/calendar-service.js';
import { refuseUnofferedCustomField } from './routes.tasks.js';

export interface TaskCalendarRoutesDeps {
  calendarService: Pick<TaskCalendarService, 'read'>;
  requireAdmin: RequireAdminFactory;
}

const API = '/api/v1/admin/tasks/calendar';

/**
 * The calendar of *Tasks* and *My tasks* (`specs/226-department-tasks/
 * contracts/admin-api.md` §4). `tasks:read`, like the list it is another view
 * of; read only (FR-040). A reversed range, more than 45 days or half a range
 * is 400. The static `calendar` segment outranks `tasks/:id`.
 */
export async function registerTaskCalendarRoutes(app: FastifyInstance, deps: TaskCalendarRoutesDeps): Promise<void> {
  const { requireAdmin, calendarService } = deps;

  app.get(API, { preHandler: requireAdmin('tasks:read') }, async (request) => ({
    data: await calendarService
      .read(TaskCalendarQuerySchema.parse(request.query ?? {}), await request.responseLanguage())
      .catch(refuseUnofferedCustomField),
  }));
}
