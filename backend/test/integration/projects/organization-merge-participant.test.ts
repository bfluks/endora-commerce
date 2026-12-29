import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandBus } from '@endora-commerce/platform/commands';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ADMIN_ID } from '../../helpers/test-actors.js';
import {
  expectOrganizationParticipantConforms,
  insertOrganizationPair,
} from '../../helpers/organization-merge-conformance.js';
import { enterSystemScope } from '@endora-commerce/platform/kernel';
import { seedCrmOrder } from '../../helpers/seed-crm.js';
import { mergeFreezeState } from '../../../../packages/platform/dist/tenancy/merge-freeze.js';
import { ProjectsOrganizationMergeParticipant } from '../../../../packages/modules/projects/src/backend/merge/organization-merge-participant.js';
import type { ProjectValueService } from '../../../../packages/modules/projects/src/backend/services/project-value-service.js';

/**
 * `specs/192-organization-merge/` T066 — the `projects` participant of an
 * Organization merge (as a holder of Organization references) over a real
 * database: `project_organizations` unioned into the survivor, then
 * `project_links.organization_id` re-pointed (the links' foreign key into
 * `project_organizations` is why the order matters), through
 * `projects.project.merge_reassign_organization`, held to
 * `expectMergeParticipant` with batches smaller than one Project's links.
 */
describe('Organization merge — the projects participant', () => {
  let h: BackendServerHandle;

  beforeAll(async () => {
    h = await setupBackendServer();
  });

  afterAll(async () => {
    await teardownBackendServer(h);
  });

  const sql = <T = unknown>(statement: string, params: unknown[] = []): Promise<T> =>
    h.em().fork().getConnection().execute(statement, params) as Promise<T>;

  async function project(organizationIds: string[]): Promise<string> {
    const id = randomUUID();
    const stageId = randomUUID();
    const connection = h.orm.em.getConnection();
    await connection.transactional(async (trx) => {
      await connection.execute(
        `insert into "projects" ("id","number","title","visibility","created_by_admin_user_id") values (?, ?, 'Merge', 'everyone', ?)`,
        [id, `PRJ-M${id.slice(0, 8)}`, TEST_ADMIN_ID],
        'run',
        trx,
      );
      await connection.execute(
        `insert into "project_stages" ("id","project_id","name","color","position") values (?, ?, 'Design', '#3b82f6', 1)`,
        [stageId, id],
        'run',
        trx,
      );
      await connection.execute(`update "projects" set "current_stage_id" = ? where "id" = ?`, [stageId, id], 'run', trx);
      for (const organizationId of organizationIds) {
        await connection.execute(
          `insert into "project_organizations" ("project_id","organization_id") values (?, ?)`,
          [id, organizationId],
          'run',
          trx,
        );
      }
    });
    return id;
  }

  const link = (projectId: string, organizationId: string, kind = 'order') =>
    sql(`insert into "project_links" ("id","project_id","record_kind","record_id","organization_id") values (?, ?, ?, ?, ?)`, [
      randomUUID(),
      projectId,
      kind,
      randomUUID(),
      organizationId,
    ]);

  it('unions the loser’s Project memberships into the survivor and re-points its links (conformance)', async () => {
    const ids = await insertOrganizationPair(h);
    const projects: string[] = [];
    const outcome = await expectOrganizationParticipantConforms({
      h,
      moduleId: 'projects',
      key: 'organization-projects',
      ids,
      batchSize: 2,
      build: (commandBus: Pick<CommandBus, 'run'>) => new ProjectsOrganizationMergeParticipant({ emFactory: () => h.em(), commandBus }),
      seed: async ({ survivorId, loserId }) => {
        // Only the loser takes part, with three links (more than one batch).
        const only = await project([loserId]);
        await link(only, loserId);
        await link(only, loserId, 'quote_request');
        await link(only, loserId, 'opportunity');
        // Both take part: the survivor's row is the twin the union meets.
        const both = await project([survivorId, loserId]);
        await link(both, loserId);
        await link(both, survivorId);
        projects.push(only, both);
      },
      snapshot: async ({ survivorId, loserId }) => ({
        organizations: await sql(
          `select "project_id","organization_id" from "project_organizations" where "organization_id" in (?, ?) order by "project_id","organization_id"`,
          [survivorId, loserId],
        ),
        links: await sql(`select "id","project_id","organization_id" from "project_links" where "organization_id" in (?, ?) order by "id"`, [
          survivorId,
          loserId,
        ]),
      }),
    });
    // 2 memberships + 4 links.
    expect(outcome.moved).toBe(6);
    const rows = await sql<Array<{ project_id: string; organization_id: string }>>(
      `select "project_id","organization_id" from "project_organizations" where "project_id" in (?, ?) order by "project_id"`,
      projects,
    );
    expect(rows.every((row) => row.organization_id === ids.survivorId)).toBe(true);
    expect(rows).toHaveLength(2);
  });

  /**
   * `specs/223-project-value-and-parties/` FR-007a, research R-2 — merging two Organizations is not a
   * move. `orders` and `projects` re-point their rows in separate steps, so between them an order and
   * its link name different Organizations; a sweep that runs then must not leave the order out.
   */
  describe.each([
    ['orders', 'projects'],
    ['projects', 'orders'],
  ] as const)('the computed value through the steps: %s first, then %s', (first, second) => {
    it('a sweep between the steps keeps the value, and after the merge the order counts', async () => {
      const { survivorId, loserId } = await insertOrganizationPair(h);
      const projectId = await project([loserId]);
      const order = await seedCrmOrder(h.em(), { organizationId: loserId });
      await sql(`insert into "project_links" ("project_id","record_kind","record_id","organization_id") values (?, 'order', ?, ?)`, [
        projectId,
        order.id,
        loserId,
      ]);
      const sweep = h.container.resolve<ProjectValueService>('projectsValueService');
      const pass = () => enterSystemScope('test: projects value sweep', () => sweep.pass(new Date(Date.now() + 1000)));
      const stored = async () =>
        (
          await sql<Array<{ computed_source: string | null; computed_amount: string | null; due: boolean }>>(
            `select "computed_source", "computed_amount", "computed_revision" <> "value_revision" as "due" from "projects" where "id" = ?`,
            [projectId],
          )
        )[0];
      const participant = new ProjectsOrganizationMergeParticipant({ emFactory: () => h.em(), commandBus: h.container.resolve<CommandBus>('commandBus') });
      const step = async (which: 'orders' | 'projects') => {
        if (which === 'orders') await sql(`update "orders" set "organization_id" = ? where "id" = ?`, [survivorId, order.id]);
        else {
          await participant.applyBatch({ mergeId, hostType: 'organization', survivorId, loserId, hostContext: {}, batchSize: 50 });
        }
      };
      const mergeId = randomUUID();
      await pass();
      expect(await stored()).toEqual({ computed_source: 'orders', computed_amount: '100.00', due: false });

      mergeFreezeState.freeze('organization', loserId, mergeId);
      try {
        await step(first);
        // Due whatever the step: a sweep runs between them.
        await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [projectId]);
        await pass();
        expect(await stored()).toEqual({ computed_source: 'orders', computed_amount: '100.00', due: false });
        await step(second);
      } finally {
        mergeFreezeState.unfreeze('organization', loserId);
      }
      // The merge completes and announces it: the survivor's projects are looked at once more,
      // whichever step came last.
      await h.eventBus.run(async () => {
        h.eventBus.emit('organization.merged.v1' as never, {
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          organizationId: survivorId,
          mergedOrganizationId: loserId,
          mergeId,
          mergedAt: new Date().toISOString(),
          source: null,
        } as never);
      });
      expect((await stored())?.due).toBe(true);
      await pass();
      expect(await stored()).toEqual({ computed_source: 'orders', computed_amount: '100.00', due: false });
    });
  });
});
