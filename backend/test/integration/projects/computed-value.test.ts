import { randomUUID } from 'node:crypto';
import type { EntityManager } from '@mikro-orm/postgresql';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OrderReadPort, QuoteRequestReadPort } from '@endora-commerce/contracts';
import type { CommandBus } from '@endora-commerce/platform/commands';
import { enterSystemScope } from '@endora-commerce/platform/kernel';
import { attachEscapeHatchAuditWriter } from '@endora-commerce/platform/lifecycle';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ADMIN_ID, TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import {
  seedCrmAdmin,
  seedCrmOrder,
  seedCrmOrganization,
  seedCrmSalesRep,
  setCrmSetting,
  submitCrmQuoteRequest,
} from '../../helpers/seed-crm.js';
import { mergeFreezeState } from '../../../../packages/platform/dist/tenancy/merge-freeze.js';
import { runWithoutTenantContext } from '../../../src/tenancy/tenant-context.js';
import { makeProjectMergeReassignCommand } from '../../../../packages/modules/projects/src/backend/commands/project-merge-reassign.command.js';
import { makeProjectMergeReassignOrganizationCommand } from '../../../../packages/modules/projects/src/backend/commands/project-merge-reassign-organization.command.js';
import {
  ProjectValueService,
  VALUE_RETRY_FAILED_MS,
  VALUE_RETRY_OWNER_DOWN_MS,
} from '../../../../packages/modules/projects/src/backend/services/project-value-service.js';
import {
  PROJECTS_ADMIN,
  callProjects,
  createProject,
  deleteProjects,
  getProject,
  seedFullReachAdmin,
  setAutomaticValues,
} from './helpers.js';

/**
 * `specs/223-project-value-and-parties/` FR-004, FR-007a, FR-011 – FR-013, FR-016, research R-2 and
 * R-4 — the stored computed value is kept fresh: a counter on the Project says its figure may be out
 * of date, the writers of R-2 raise it, and a scheduled sweep recomputes, in the system scope, what is
 * due, awaiting its quotes, or not checked for an hour.
 *
 * The concurrency cases run on **two connections with their steps interleaved**: the sweep is held
 * inside its read by a port that waits on the case, and the other connection acts meanwhile. Nothing
 * here waits on a clock.
 */
describe('projects — the computed value kept fresh (223 R-2, R-4)', () => {
  let h: BackendServerHandle;
  const created: string[] = [];
  const HOUR = 60 * 60_000;

  type Stored = {
    computed_amount: string | null;
    computed_currency: string | null;
    computed_source: string | null;
    computed_agreement: string | null;
    computed_quote_request_id: string | null;
    value_revision: number;
    computed_revision: number;
    value_retry_at: Date | string | null;
    version: number;
    updated_at: Date | string;
  };

  const sql = async <T>(query: string, params: unknown[] = []): Promise<T[]> =>
    (await h.em().fork().getConnection().execute(query, params)) as T[];

  const stored = async (projectId: string): Promise<Stored> => {
    const [row] = await sql<Stored>(
      `select "computed_amount", "computed_currency", "computed_source", "computed_agreement", "computed_quote_request_id",
              "value_revision", "computed_revision", "value_retry_at", "version", "updated_at"
         from "projects" where "id" = ?`,
      [projectId],
    );
    return row!;
  };
  const retryAt = (row: Stored): number | null => (row.value_retry_at === null ? null : new Date(row.value_retry_at).getTime());
  const due = async (projectId: string): Promise<boolean> => {
    const row = await stored(projectId);
    return row.value_revision !== row.computed_revision;
  };

  /** A clock a second past the database's, as the order join's test keeps it. */
  const soon = (): Date => new Date(Date.now() + 1000);

  /** One tick of the composed consumer, outside any tenant context. */
  const tick = (now: Date = soon()): Promise<void> =>
    runWithoutTenantContext(() => h.container.resolve<(now?: Date) => Promise<void>>('projectsValueSweepJob')(now));

  /** A sweep over the real tables, with its owners' ports wrapped by the case. */
  function sweepWith(
    overrides: {
      orders?: Pick<OrderReadPort, 'findByIds'>;
      quoteRequests?: Pick<QuoteRequestReadPort, 'findByIds' | 'amountsOf'>;
      isPresent?: () => boolean;
    } = {},
  ) {
    const errors: Array<{ context: Record<string, unknown>; message: string }> = [];
    const service = new ProjectValueService({
      emFactory: () => h.em().fork(),
      commandBus: h.container.resolve<CommandBus>('commandBus'),
      orders: overrides.orders ?? h.container.resolve<OrderReadPort>('orderReadPort'),
      quoteRequests: overrides.quoteRequests ?? h.container.resolve<QuoteRequestReadPort>('quoteRequestReadPort'),
      quotesPresent: () => true,
      isPresent: overrides.isPresent ?? (() => true),
      log: {
        info: () => undefined,
        error: (context: object, message?: string) => void errors.push({ context: context as Record<string, unknown>, message: message ?? '' }),
      },
    });
    const pass = (now: Date = soon()) => enterSystemScope('test: projects value sweep', () => service.pass(now));
    return { service, pass, errors };
  }

  const orders = () => h.container.resolve<OrderReadPort>('orderReadPort');

  /** Released once the case calls `open()`; the sweep waits on it inside its read. */
  function gate() {
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => (open = resolve));
    let reached: () => void = () => undefined;
    const arrived = new Promise<void>((resolve) => (reached = resolve));
    return { open, opened, arrived, reached };
  }

  async function project(title: string, organizationIds: string[] = [TEST_ORGANIZATION_ID]) {
    const made = await createProject(h, { title, organizationIds, visibility: 'everyone' });
    created.push(made.id);
    return made;
  }

  async function link(projectId: string, kind: 'order' | 'quote_request', recordId: string, cookies?: Record<string, string>) {
    const response = await callProjects(h, 'POST', `/${projectId}/links`, { payload: { kind, recordId }, ...(cookies ? { cookies } : {}) });
    expect(response.statusCode, response.body).toBe(201);
    return (response.json() as { data: { id: string } }).data.id;
  }

  async function projectWithOrder(title: string) {
    const made = await project(title);
    const order = await seedCrmOrder(h.em());
    const linkId = await link(made.id, 'order', order.id);
    return { project: made, orderId: order.id, linkId };
  }

  async function projectWithQuote(title: string) {
    const made = await project(title);
    const quote = await submitCrmQuoteRequest(h);
    await link(made.id, 'quote_request', quote.id);
    return { project: made, quoteId: quote.id };
  }

  /** Everything due, awaiting or old is computed: the next case starts from a settled table. */
  const settle = () => sweepWith().pass();

  beforeAll(async () => {
    h = await setupBackendServer();
    await setAutomaticValues(h, true);
  });

  afterEach(() => {
    mergeFreezeState.clear();
  });

  afterAll(async () => {
    await setAutomaticValues(h, false);
    await deleteProjects(h, created);
    await teardownBackendServer(h);
  });

  describe('storing a batch (T041)', () => {
    it('stores the figure as bookkeeping: neither version nor updated_at moves, no history, and a second run changes nothing', async () => {
      const { project: made, orderId } = await projectWithOrder('Stored from its order');
      const before = await stored(made.id);
      const audit = (await h.auditLogService.query({ objectId: made.id })).length;
      const valueChanges = await sql(`select 1 from "project_value_changes" where "project_id" = ?`, [made.id]);
      expect(before.value_revision).toBeGreaterThan(before.computed_revision);

      await settle();

      const after = await stored(made.id);
      expect(after).toMatchObject({
        computed_amount: '100.00',
        computed_currency: 'PLN',
        computed_source: 'orders',
        computed_agreement: null,
        computed_quote_request_id: null,
        computed_revision: after.value_revision,
        version: before.version,
        updated_at: before.updated_at,
      });
      expect((await h.auditLogService.query({ objectId: made.id })).length).toBe(audit);
      expect(await sql(`select 1 from "project_value_changes" where "project_id" = ?`, [made.id])).toEqual(valueChanges);
      expect(orderId).toBeTruthy();

      const { service } = sweepWith();
      const again = await enterSystemScope('test: projects value sweep', () => service.pass(soon()));
      expect(again.stored).toBe(0);
      expect(await stored(made.id)).toEqual(after);
    });

    it('a merged project is skipped', async () => {
      const survivor = await project('Merge survivor');
      const loser = await project('Merged away');
      await sql(`update "projects" set "merged_into_project_id" = ? where "id" = ?`, [survivor.id, loser.id]);
      await settle();
      expect(await stored(loser.id)).toMatchObject({ computed_revision: 0, computed_source: null });
    });

    it('a change between the read and the write leaves the project due', async () => {
      const { project: made } = await projectWithOrder('Changed under the sweep');
      const { pass } = sweepWith({
        orders: {
          findByIds: async (ids, options) => {
            // On the other connection, while the sweep holds what it read.
            await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [made.id]);
            return orders().findByIds(ids, options);
          },
        },
      });
      await pass();
      const after = await stored(made.id);
      expect(after.computed_source).toBe('orders');
      expect(after.value_revision).toBe(after.computed_revision + 1);
    });

    it('of two passes at one revision, the one that began earlier does not win', async () => {
      const { project: made, orderId } = await projectWithOrder('Two passes');
      await settle();
      await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [made.id]);
      const held = gate();
      const early = sweepWith({
        orders: {
          findByIds: async (ids, options) => {
            const read = await orders().findByIds(ids, options);
            if (!ids.includes(orderId)) return read;
            held.reached();
            await held.opened;
            return read;
          },
        },
      });
      const earlyPass = early.pass();
      await held.arrived;
      // Announced by nothing: the next pass reads it, the held one has already read the old amount.
      await sql(`update "orders" set "subtotal" = '250.00' where "id" = ?`, [orderId]);
      await sweepWith().pass();
      expect((await stored(made.id)).computed_amount).toBe('250.00');

      held.open();
      await earlyPass;
      expect((await stored(made.id)).computed_amount).toBe('250.00');
    });

    it('a project an editor holds locked is skipped without waiting, and stays due', async () => {
      const { project: made } = await projectWithOrder('Locked by an editor');
      const connection = h.orm.em.fork().getConnection();
      await connection.transactional(async (trx) => {
        await connection.execute(`select "id" from "projects" where "id" = ? for update`, [made.id], 'all', trx);
        await sweepWith().pass();
        expect(await due(made.id)).toBe(true);
      });
      await settle();
      expect(await due(made.id)).toBe(false);
    });

    it('counts every linked quote whoever caused the computation, also one hidden from the administrator who linked it (222 FR-008)', async () => {
      const writer = await seedCrmAdmin(h.em(), 'value-own', ['projects:read', 'projects:write', 'rfqs:handle', 'rfqs:read']);
      try {
        await h.settings.adminService.setValueForAllChannels('quote_requests.visibility', 'own', null, { actorAdminUserId: null });
        const made = await project('Quote hidden from its linker');
        const quote = await submitCrmQuoteRequest(h);
        // The writer is its assignee, so they see it and may link it.
        await sql(`update "quote_requests" set "assigned_admin_user_id" = ? where "id" = ?`, [writer.adminUserId, quote.id]);
        await link(made.id, 'quote_request', quote.id, writer.cookies);
        // Assigned to somebody else: no longer theirs to see.
        await sql(`update "quote_requests" set "assigned_admin_user_id" = ? where "id" = ?`, [TEST_ADMIN_ID, quote.id]);
        const hidden = await h.app.inject({ method: 'GET', url: `/api/v1/admin/quote-requests/${quote.id}`, cookies: writer.cookies });
        expect(hidden.statusCode, hidden.body).toBe(404);

        await settle();

        expect(await stored(made.id)).toMatchObject({ computed_source: 'quote', computed_amount: '84.00', computed_quote_request_id: quote.id });
      } finally {
        await h.settings.adminService.setValueForAllChannels('quote_requests.visibility', 'everyone', null, { actorAdminUserId: null });
        writer.undo();
      }
    });
  });

  describe('the writers that raise the counter (T042)', () => {
    async function revisionAndStamp(projectId: string) {
      const row = await stored(projectId);
      return { revision: row.value_revision, version: row.version, updatedAt: new Date(row.updated_at).getTime() };
    }

    it('a link and an unlink each raise it, and updated_at and version are what they were without this feature', async () => {
      const made = await project('Raised by its links');
      const order = await seedCrmOrder(h.em());
      const before = await stored(made.id);

      const linkId = await link(made.id, 'order', order.id);
      const linked = await stored(made.id);
      expect(linked.value_revision).toBe(before.value_revision + 1);
      // A link moves neither token, as before this feature.
      expect([linked.version, linked.updated_at]).toEqual([before.version, before.updated_at]);

      const unlinked = await callProjects(h, 'DELETE', `/${made.id}/links/${linkId}`);
      expect(unlinked.statusCode, unlinked.body).toBe(204);
      const after = await stored(made.id);
      expect(after.value_revision).toBe(before.value_revision + 2);
      expect([after.version, after.updated_at]).toEqual([before.version, before.updated_at]);
    });

    it('a project merge raises both projects', async () => {
      const survivor = await project('Project merge survivor');
      const { project: loser } = await projectWithOrder('Project merge loser');
      const [s0, l0] = [await revisionAndStamp(survivor.id), await revisionAndStamp(loser.id)];
      await h.container
        .resolve<CommandBus>('commandBus')
        .run(makeProjectMergeReassignCommand({ mergeId: randomUUID(), hostType: 'project', survivorId: survivor.id, loserId: loser.id, hostContext: {}, batchSize: 50 }));
      expect(await revisionAndStamp(survivor.id)).toEqual({ ...s0, revision: s0.revision + 1 });
      expect(await revisionAndStamp(loser.id)).toEqual({ ...l0, revision: l0.revision + 1 });
    });

    it('an Organization merge raises the projects whose links it re-points', async () => {
      const loserOrg = await seedCrmOrganization(h.em(), 'value merge loser');
      const survivorOrg = await seedCrmOrganization(h.em(), 'value merge survivor');
      const made = await project('Organization merge', [loserOrg]);
      const order = await seedCrmOrder(h.em(), { organizationId: loserOrg });
      await link(made.id, 'order', order.id);
      const before = await revisionAndStamp(made.id);
      await h.container
        .resolve<CommandBus>('commandBus')
        .run(makeProjectMergeReassignOrganizationCommand({ mergeId: randomUUID(), hostType: 'organization', survivorId: survivorOrg, loserId: loserOrg, hostContext: {}, batchSize: 50 }));
      expect(await revisionAndStamp(made.id)).toEqual({ ...before, revision: before.revision + 1 });
    });
  });

  describe('the hourly check and the backfill (T044)', () => {
    it('existing projects are filled without opening them', async () => {
      const { project: fromQuote, quoteId } = await projectWithQuote('Filled by the backfill');
      // As a project from before the upgrade: never computed.
      await sql(`update "projects" set "computed_revision" = 0, "value_revision" = 1, "computed_at" = null where "id" = ?`, [fromQuote.id]);
      await tick();
      expect(await stored(fromQuote.id)).toMatchObject({
        computed_source: 'quote',
        computed_amount: '84.00',
        computed_currency: 'PLN',
        computed_quote_request_id: quoteId,
        computed_revision: 1,
      });
    });

    it('a quote edit nobody announces is found by the hourly check', async () => {
      const { project: made, quoteId } = await projectWithQuote('Edited by its customer');
      await settle();
      await sql(`update "quote_request_items" set "desired_unit_price" = 20 where "quote_request_id" = ?`, [quoteId]);
      await tick();
      expect((await stored(made.id)).computed_amount).toBe('84.00');
      await tick(new Date(Date.now() + HOUR + 60_000));
      expect((await stored(made.id)).computed_amount).toBe('140.00');
    });

    it('a failing batch is tried project by project: the failing one is put off and logged once, the others are stored', async () => {
      await settle();
      const failing = await projectWithOrder('Fails alone');
      const others = [await projectWithOrder('Stored beside it'), await projectWithOrder('Stored beside it too')];
      let failingReads = 0;
      const { pass, errors } = sweepWith({
        orders: {
          findByIds: async (ids, options) => {
            if (ids.includes(failing.orderId)) {
              failingReads += 1;
              throw new Error(`orders: cannot read ${failing.orderId}`);
            }
            return orders().findByIds(ids, options);
          },
        },
      });
      const now = soon();
      await pass(now);
      for (const other of others) expect(await stored(other.project.id)).toMatchObject({ computed_source: 'orders', computed_amount: '100.00' });
      const putOff = await stored(failing.project.id);
      expect(putOff.computed_revision).toBe(0);
      expect(retryAt(putOff)).toBe(now.getTime() + VALUE_RETRY_FAILED_MS);
      // The batch once, then the project alone once: not taken again in that pass.
      expect(failingReads).toBe(2);
      expect(errors).toHaveLength(1);
      expect(errors[0]!.context).toMatchObject({ projectId: failing.project.id });
      // The full error, not a summary of it.
      expect(errors[0]!.context['err']).toBeInstanceOf(Error);
      expect((errors[0]!.context['err'] as Error).message).toBe(`orders: cannot read ${failing.orderId}`);
    });

    describe('a figure the database refuses to store (R-4)', () => {
      /** Beyond `numeric(18,2)`: the read succeeds, the write of the batch fails. */
      const TOO_LARGE = '123456789012345678.00';

      async function storeFails(subtotalOf: (orderId: string, failingOrderId: string) => string | null) {
        await settle();
        const failing = await projectWithOrder('Its figure cannot be stored');
        const others = [await projectWithOrder('Stored beside the refused one'), await projectWithOrder('Stored after it')];
        const old = await projectWithQuote('Checked an hour ago');
        await settle();
        for (const each of [failing, ...others]) {
          await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [each.project.id]);
        }
        await sql(`update "projects" set "computed_at" = now() - interval '2 hours', "computed_amount" = '1.00' where "id" = ?`, [old.project.id]);
        const sweep = sweepWith({
          orders: {
            findByIds: async (ids, options) =>
              (await orders().findByIds(ids, options)).map((order) => {
                const subtotal = subtotalOf(order.id, failing.orderId);
                return subtotal === null ? order : { ...order, subtotal };
              }),
          },
        });
        const now = soon();
        return { failing, others, old, now, errors: sweep.errors, pass: () => sweep.pass(now) };
      }

      it('is put off alone and logged once with its full error; the rest of the batch is stored and the pass goes on to its next step', async () => {
        const run = await storeFails((orderId, failingOrderId) => (orderId === failingOrderId ? TOO_LARGE : null));
        await run.pass();
        for (const other of run.others) {
          const row = await stored(other.project.id);
          expect(row).toMatchObject({ computed_source: 'orders', computed_amount: '100.00' });
          expect(row.computed_revision).toBe(row.value_revision);
        }
        const putOff = await stored(run.failing.project.id);
        expect(putOff.computed_revision).not.toBe(putOff.value_revision);
        expect(retryAt(putOff)).toBe(run.now.getTime() + VALUE_RETRY_FAILED_MS);
        expect((await stored(run.old.project.id)).computed_amount).toBe('84.00');
        expect(run.errors.map((entry) => entry.context['projectId'])).toEqual([run.failing.project.id]);
        // numeric_value_out_of_range
        expect((run.errors[0]!.context['err'] as Error & { code?: string }).code).toBe('22003');
      });

      it('a violated constraint is logged with the full error the database gave', async () => {
        const run = await storeFails(() => null);
        const constraint = `projects_test_refused_${run.failing.project.id.slice(0, 8)}`;
        // Refuses the store, which raises `computed_revision`, and lets the put-off through.
        const { value_revision: revision } = await stored(run.failing.project.id);
        await sql(
          `alter table "projects" add constraint "${constraint}"
             check ("id" <> '${run.failing.project.id}' or "computed_revision" < ${Number(revision)}) not valid`,
        );
        try {
          await run.pass();
        } finally {
          await sql(`alter table "projects" drop constraint "${constraint}"`);
        }
        expect(run.errors).toHaveLength(1);
        const err = run.errors[0]!.context['err'] as Error & { code?: string; constraint?: string; detail?: string };
        expect(err).toMatchObject({ code: '23514', constraint });
        expect(err.message).toContain(constraint);
        expect(err.detail).toContain('Failing row contains');
      });
    });

    it('a batch of one failing project is put off, and the awaiting and hourly steps still run', async () => {
      await settle();
      const failing = await projectWithOrder('The only one due, failing');
      const awaiting = await projectWithQuote('Awaiting its quotes');
      const old = await projectWithQuote('Not checked for an hour');
      await settle();
      await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [failing.project.id]);
      await sql(
        `update "projects" set "computed_source" = 'quote', "computed_amount" = null, "computed_currency" = null,
                "computed_agreement" = null, "computed_quote_request_id" = null where "id" = ?`,
        [awaiting.project.id],
      );
      await sql(`update "projects" set "computed_at" = now() - interval '2 hours', "computed_amount" = '1.00' where "id" = ?`, [old.project.id]);
      const { pass, errors } = sweepWith({
        orders: {
          findByIds: async (ids, options) => {
            if (ids.includes(failing.orderId)) throw new Error('orders: this one fails');
            return orders().findByIds(ids, options);
          },
        },
      });
      const now = soon();
      await pass(now);
      expect(retryAt(await stored(failing.project.id))).toBe(now.getTime() + VALUE_RETRY_FAILED_MS);
      expect(errors.map((entry) => entry.context['projectId'])).toEqual([failing.project.id]);
      expect(await stored(awaiting.project.id)).toMatchObject({ computed_source: 'quote', computed_amount: '84.00' });
      expect((await stored(old.project.id)).computed_amount).toBe('84.00');
    });

    it('with an owner down the batch is put off for a minute with one log line, and the other steps run', async () => {
      await settle();
      const down = [await projectWithOrder('Orders down, one'), await projectWithOrder('Orders down, two')];
      const old = await projectWithQuote('Old, from a quote');
      await settle();
      for (const each of down) await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [each.project.id]);
      await sql(`update "projects" set "computed_at" = now() - interval '2 hours', "computed_amount" = '1.00' where "id" = ?`, [old.project.id]);
      const { pass, errors } = sweepWith({
        orders: {
          findByIds: async () => {
            throw new Error('orders: connection refused');
          },
        },
      });
      const now = soon();
      await pass(now);
      for (const each of down) {
        expect(retryAt(await stored(each.project.id))).toBe(now.getTime() + VALUE_RETRY_OWNER_DOWN_MS);
      }
      expect(errors).toHaveLength(1);
      expect(errors[0]!.context['projectIds']).toEqual(expect.arrayContaining(down.map((each) => each.project.id)));
      expect((errors[0]!.context['err'] as Error).message).toBe('orders: connection refused');
      expect((await stored(old.project.id)).computed_amount).toBe('84.00');
    });

    it('after the owner looked down, a later failing batch of the pass is put off without single tries', async () => {
      await settle();
      const due = [await projectWithOrder('Due while orders are down, one'), await projectWithOrder('Due while orders are down, two')];
      const awaiting = [await projectWithOrder('Awaiting while orders are down, one'), await projectWithOrder('Awaiting while orders are down, two')];
      await settle();
      for (const each of due) await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [each.project.id]);
      // The second step's batch: selected by its stored columns, read through the same failing owner.
      await sql(
        `update "projects" set "computed_source" = 'quote', "computed_amount" = null, "computed_currency" = null where "id" = any(?::uuid[])`,
        [`{${awaiting.map((each) => each.project.id).join(',')}}`],
      );
      let reads = 0;
      const { pass, errors } = sweepWith({
        orders: {
          findByIds: async () => {
            reads += 1;
            throw new Error('orders: connection refused');
          },
        },
      });
      const now = soon();
      await pass(now);
      // The first batch, then each of its two projects alone; the second batch once, and none of its projects alone.
      expect(reads).toBe(4);
      for (const each of [...due, ...awaiting]) {
        expect(retryAt(await stored(each.project.id))).toBe(now.getTime() + VALUE_RETRY_OWNER_DOWN_MS);
      }
      expect(errors).toHaveLength(2);
    });

    it('a put-off does not wait for a row another connection holds, puts off the others, and leaves the held one alone for the pass', async () => {
      await settle();
      const held = await projectWithOrder('Held by an editor while orders are down');
      const free = await projectWithOrder('Free while orders are down');
      await settle();
      for (const each of [held, free]) await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [each.project.id]);
      let reads = 0;
      const { pass } = sweepWith({
        orders: {
          findByIds: async () => {
            reads += 1;
            throw new Error('orders: connection refused');
          },
        },
      });
      const now = soon();
      const connection = h.orm.em.fork().getConnection();
      await connection.transactional(async (trx) => {
        await connection.execute(`select "id" from "projects" where "id" = ? for update`, [held.project.id], 'all', trx);
        await pass(now);
      });
      expect(retryAt(await stored(free.project.id))).toBe(now.getTime() + VALUE_RETRY_OWNER_DOWN_MS);
      expect(retryAt(await stored(held.project.id))).toBeNull();
      // The batch, then each project alone: the held one is not selected again in that pass.
      expect(reads).toBe(3);
    });

    it('stops before the next batch once Projects is switched off', async () => {
      await settle();
      const first = await projectWithOrder('Due before Projects is switched off');
      const later = await projectWithQuote('Old when Projects is switched off');
      await settle();
      await sql(`update "projects" set "value_revision" = "value_revision" + 1 where "id" = ?`, [first.project.id]);
      await sql(`update "projects" set "computed_at" = now() - interval '2 hours', "computed_amount" = '1.00' where "id" = ?`, [later.project.id]);
      let asked = 0;
      // Present for the first batch, switched off before the second.
      const { pass } = sweepWith({ isPresent: () => (asked += 1) === 1 });
      const summary = await pass();
      expect(summary.batches).toBe(1);
      expect(await due(first.project.id)).toBe(false);
      expect((await stored(later.project.id)).computed_amount).toBe('1.00');
    });

    it('100 link, unlink and status changes made during a backfill are all stored after one tick (SC-002)', async () => {
      await settle();
      // The backlog: 300 projects from before the upgrade, more than one batch.
      const backlog: string[] = [];
      const connection = h.orm.em.fork().getConnection();
      await connection.transactional(async (trx) => {
        for (let i = 0; i < 300; i += 1) {
          const id = randomUUID();
          const stageId = randomUUID();
          await connection.execute(
            `insert into "projects" ("id", "number", "title", "visibility", "created_by_admin_user_id") values (?, ?, 'Backlog', 'everyone', ?)`,
            [id, `PRJ-B${id.slice(0, 8)}`, TEST_ADMIN_ID],
            'run',
            trx,
          );
          await connection.execute(
            `insert into "project_stages" ("id", "project_id", "name", "color", "position") values (?, ?, 'Design', '#3b82f6', 1)`,
            [stageId, id],
            'run',
            trx,
          );
          await connection.execute(`update "projects" set "current_stage_id" = ? where "id" = ?`, [stageId, id], 'run', trx);
          // Linked to an order its owner no longer answers: the backfill reads orders, and counts none.
          await connection.execute(
            `insert into "project_organizations" ("project_id", "organization_id") values (?, ?)`,
            [id, TEST_ORGANIZATION_ID],
            'run',
            trx,
          );
          await connection.execute(
            `insert into "project_links" ("project_id", "record_kind", "record_id", "organization_id") values (?, 'order', ?, ?)`,
            [id, randomUUID(), TEST_ORGANIZATION_ID],
            'run',
            trx,
          );
          backlog.push(id);
        }
      });
      created.push(...backlog);
      // One at a time: each creation is a request of its own.
      const toLink: Array<{ id: string; orderId: string }> = [];
      for (let i = 0; i < 50; i += 1) toLink.push({ id: (await project(`Linked during the backfill ${i}`)).id, orderId: (await seedCrmOrder(h.em())).id });
      const toUnlink: Array<Awaited<ReturnType<typeof projectWithOrder>>> = [];
      for (let i = 0; i < 25; i += 1) toUnlink.push(await projectWithOrder(`Unlinked during the backfill ${i}`));
      const toCancel: Array<Awaited<ReturnType<typeof projectWithOrder>>> = [];
      for (let i = 0; i < 25; i += 1) toCancel.push(await projectWithOrder(`Cancelled during the backfill ${i}`));
      await settle();
      await sql(`update "projects" set "value_revision" = 1, "computed_revision" = 0 where "id" = any(?::uuid[])`, [`{${backlog.join(',')}}`]);

      let changed = false;
      const changes = async () => {
        for (const each of toLink) await link(each.id, 'order', each.orderId);
        for (const each of toUnlink) {
          const response = await callProjects(h, 'DELETE', `/${each.project.id}/links/${each.linkId}`);
          expect(response.statusCode, response.body).toBe(204);
        }
        for (const each of toCancel) {
          await sql(`update "orders" set "status" = 'cancelled' where "id" = ?`, [each.orderId]);
          await h.eventBus.run(async () => {
            h.eventBus.emit('order.status_changed.v1' as never, {
              eventId: randomUUID(),
              occurredAt: new Date().toISOString(),
              orderId: each.orderId,
              organizationId: TEST_ORGANIZATION_ID,
              salesChannelId: randomUUID(),
              from: 'new',
              to: 'cancelled',
            } as never);
          });
        }
      };
      // The composed job, with the changes made inside its first read: while the backfill runs.
      const realOrders = orders();
      const findByIds = realOrders.findByIds.bind(realOrders);
      realOrders.findByIds = async (ids, options) => {
        if (!changed) {
          changed = true;
          await changes();
        }
        return findByIds(ids, options);
      };
      const quotes = h.container.resolve<QuoteRequestReadPort>('quoteRequestReadPort');
      const quotesFindByIds = quotes.findByIds.bind(quotes);
      quotes.findByIds = async (ids, options) => {
        if (!changed) {
          changed = true;
          await changes();
        }
        return quotesFindByIds(ids, options);
      };
      try {
        await tick();
      } finally {
        realOrders.findByIds = findByIds;
        quotes.findByIds = quotesFindByIds;
      }
      expect(changed).toBe(true);
      for (const each of toLink) expect(await stored(each.id)).toMatchObject({ computed_source: 'orders', computed_amount: '100.00' });
      for (const each of [...toUnlink.map((u) => u.project), ...toCancel.map((c) => c.project)]) {
        const row = await stored(each.id);
        expect(row).toMatchObject({ computed_source: null, computed_amount: null });
        expect(row.computed_revision).toBe(row.value_revision);
      }
      for (const id of backlog.slice(0, 5)) expect(await due(id)).toBe(false);
    });
  });

  describe('the live value of the project’s screen (T049)', () => {
  /** An Organization in somebody else's book: out of a representative's reach. */
  let elsewhereId: string | undefined;
  const elsewhere = async (): Promise<string> => (elsewhereId ??= await seedCrmOrganization(h.em().fork(), '223 elsewhere'));
    const undo: Array<() => void> = [];
    let rep: { cookies: { b2b_session: string } };
    let noQuotes: { cookies: { b2b_session: string } };
    let narrowed: { cookies: { b2b_session: string }; adminUserId: string };

    beforeAll(async () => {
      const seeded = [
        (rep = await seedCrmSalesRep(h.em().fork(), [TEST_ORGANIZATION_ID], ['projects:read', 'orders:read', 'rfqs:read'])),
        (noQuotes = await seedFullReachAdmin(h, 'live-no-quotes', ['projects:read', 'orders:read'])),
        (narrowed = await seedFullReachAdmin(h, 'live-narrowed', ['projects:read', 'orders:read', 'rfqs:read'])),
      ] as Array<{ undo: () => void }>;
      for (const each of seeded) undo.push(each.undo);
    });

    afterAll(async () => {
      await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
      for (const each of undo) each();
    });

    const computedAs = async (projectId: string, cookies?: Record<string, string>) =>
      (await getProject(h, projectId, cookies)).valueDetail!.computed;
    const UNAVAILABLE = { value: null, source: null, agreement: null, unavailable: true, leftOut: [] };

    /** A quote of 7 lines at `price`, created a second after the previous one. */
    async function quoteAt(price: number, createdAt: Date) {
      const quote = await submitCrmQuoteRequest(h, { desiredUnitPrice: price });
      await sql(`update "quote_requests" set "created_at" = ? where "id" = ?`, [createdAt, quote.id]);
      return quote;
    }

    /** A project with an older quote (7 × 12) and a newer one (7 × 31), settled: it stores the newer one. */
    async function projectWithTwoQuotes(title: string) {
      const made = await project(title);
      const older = await quoteAt(12, new Date(Date.UTC(2026, 0, 1)));
      const newer = await quoteAt(31, new Date(Date.UTC(2026, 0, 2)));
      await link(made.id, 'quote_request', older.id);
      await link(made.id, 'quote_request', newer.id);
      await settle();
      expect((await stored(made.id)).computed_amount).toBe('217.00');
      return { project: made, older, newer };
    }

    const OLDER = { value: { amount: '84.00', currency: 'PLN' }, source: 'quote', agreement: 'none', unavailable: false, leftOut: [] };
    const NEWER = { ...OLDER, value: { amount: '217.00', currency: 'PLN' } };

    it('is current before the sweep has run', async () => {
      const made = await project('Opened before the sweep');
      await link(made.id, 'order', (await seedCrmOrder(h.em())).id);
      expect(await computedAs(made.id)).toEqual({ value: { amount: '100.00', currency: 'PLN' }, source: 'orders', agreement: null, unavailable: false, leftOut: [] });
    });

    it('marks the project due once when its live figure differs from the stored one', async () => {
      const { project: made, quoteId } = await projectWithQuote('Edited by its customer, then opened');
      await settle();
      await sql(`update "quote_request_items" set "desired_unit_price" = 20 where "quote_request_id" = ?`, [quoteId]);
      const before = (await stored(made.id)).value_revision;
      expect((await computedAs(made.id)).value).toEqual({ amount: '140.00', currency: 'PLN' });
      await computedAs(made.id);
      expect((await stored(made.id)).value_revision).toBe(before + 1);
    });

    it('after a quote moved out of a limited reader’s reach, gives them the value without it, never the stored one', async () => {
      const { project: made, newer } = await projectWithTwoQuotes('The newer quote moves');
      await sql(`update "quote_requests" set "organization_id" = ? where "id" = ?`, [await elsewhere(), newer.id]);
      expect(await computedAs(made.id, rep.cookies)).toEqual(OLDER);
    });

    it('takes a quote Quote Requests stops answering between its two reads as unanswered, never as one without a price', async () => {
      const { project: made, newer } = await projectWithTwoQuotes('The newer quote goes out of reach between two reads');
      const quotes = h.container.resolve<QuoteRequestReadPort>('quoteRequestReadPort');
      const amountsOf = quotes.amountsOf.bind(quotes);
      // The reader's own amounts no longer answer the newer quote; the second read, in the system scope, still finds it.
      const between = vi.spyOn(quotes, 'amountsOf').mockImplementationOnce(async (ids) => {
        const amounts = await amountsOf(ids);
        amounts.delete(newer.id);
        return amounts;
      });
      try {
        expect(await computedAs(made.id, rep.cookies)).toEqual(UNAVAILABLE);
      } finally {
        between.mockRestore();
      }
    });

    it('gives a reader who holds neither rfqs:read nor rfqs:handle no amount, currency, agreement or left-out order', async () => {
      const { project: made } = await projectWithQuote('Valued by its quote');
      await settle();
      const detail = await getProject(h, made.id, noQuotes.cookies);
      expect(detail.valueDetail!.computed).toEqual(UNAVAILABLE);
      expect({ value: detail.value, valueBasis: detail.valueBasis }).toEqual({
        value: null,
        valueBasis: { origin: 'computed', source: null, agreement: null, unavailable: true },
      });
    });

    describe('while two Organizations are being merged', () => {
      it.each(['before', 'after'] as const)(
        '%s the projects step, a limited reader from whom an order the sum comes from is withheld gets unavailable, and nothing is marked due',
        async (step) => {
          const em = h.em().fork();
          const loser = await seedCrmOrganization(em, '223 merged away');
          const survivor = await seedCrmOrganization(em, '223 survivor');
          const made = await project('Valued during a merge', [loser]);
          const staying = await seedCrmOrder(h.em(), { organizationId: loser });
          const moving = await seedCrmOrder(h.em(), { organizationId: loser });
          await link(made.id, 'order', staying.id);
          await link(made.id, 'order', moving.id);
          await settle();
          const reader = await seedCrmSalesRep(h.em().fork(), [step === 'before' ? loser : survivor], ['projects:read', 'orders:read']);
          undo.push(reader.undo);
          mergeFreezeState.freeze('organization', loser, randomUUID());
          if (step === 'before') {
            // The orders step has re-pointed one order, in its first batch; the links still name the loser.
            await sql(`update "orders" set "organization_id" = ? where "id" = ?`, [survivor, moving.id]);
          } else {
            // The projects step has re-pointed the links; the orders step has re-pointed one order so far.
            await sql(`insert into "project_organizations" ("project_id", "organization_id") values (?, ?)`, [made.id, survivor]);
            await sql(`update "project_links" set "organization_id" = ? where "project_id" = ?`, [survivor, made.id]);
            await sql(`delete from "project_organizations" where "project_id" = ? and "organization_id" = ?`, [made.id, loser]);
            await sql(`update "orders" set "organization_id" = ? where "id" = ?`, [survivor, staying.id]);
          }
          const before = await stored(made.id);
          expect(await computedAs(made.id, reader.cookies)).toEqual(UNAVAILABLE);
          expect((await stored(made.id)).value_revision).toBe(before.value_revision);
        },
      );
    });

    describe('for an administrator of full reach while quote_requests.visibility is own', () => {
      const assign = (quoteId: string, adminUserId: string | null) =>
        sql(`update "quote_requests" set "assigned_admin_user_id" = ? where "id" = ?`, [adminUserId, quoteId]);

      beforeAll(async () => {
        await setCrmSetting(h, 'quote_requests.visibility', 'own');
      });

      afterAll(async () => {
        await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
      });

      it('the newest quote hidden and an older one seen give unavailable, not the older amount, and say nothing of the hidden one', async () => {
        const { project: made, older, newer } = await projectWithTwoQuotes('The newer quote is hidden');
        // A number nothing else in the answer could contain by chance.
        const hiddenNumber = `RFQ-HIDDEN-${randomUUID().slice(0, 8)}`;
        await sql(`update "quote_requests" set "business_id" = ? where "id" = ?`, [hiddenNumber, newer.id]);
        await assign(older.id, narrowed.adminUserId);
        const before = (await stored(made.id)).value_revision;
        const response = await callProjects(h, 'GET', `/${made.id}`, { cookies: narrowed.cookies });
        expect(response.statusCode, response.body).toBe(200);
        expect((response.json() as { data: { valueDetail: unknown } }).data.valueDetail).toEqual({ manual: null, computed: UNAVAILABLE });
        expect(response.body).not.toContain('217');
        expect(response.body).not.toContain(hiddenNumber);
        expect(response.body).not.toContain(newer.id);
        expect((await stored(made.id)).value_revision).toBe(before);
      });

      it('the hidden newest quote deleted instead gives the older amount', async () => {
        const { project: made, older, newer } = await projectWithTwoQuotes('The newer quote is deleted');
        await assign(older.id, narrowed.adminUserId);
        await sql(`delete from "quote_requests" where "id" = ?`, [newer.id]);
        expect(await computedAs(made.id, narrowed.cookies)).toEqual(OLDER);
      });

      it.each([
        { case: 'an older quote hidden', older: 'Pending' },
        { case: 'an older canceled quote hidden', older: 'Canceled' },
      ])('$case leaves the value as it is', async ({ older: status }) => {
        const { project: made, older, newer } = await projectWithTwoQuotes(`Hidden behind: ${status}`);
        await sql(`update "quote_requests" set "status" = ? where "id" = ?`, [status, older.id]);
        await assign(newer.id, narrowed.adminUserId);
        expect(await computedAs(made.id, narrowed.cookies)).toEqual(NEWER);
      });

      it('a counting order gives the orders’ sum whatever quote is hidden', async () => {
        const { project: made } = await projectWithTwoQuotes('Orders count over hidden quotes');
        await link(made.id, 'order', (await seedCrmOrder(h.em())).id);
        expect(await computedAs(made.id, narrowed.cookies)).toEqual({ value: { amount: '100.00', currency: 'PLN' }, source: 'orders', agreement: null, unavailable: false, leftOut: [] });
      });
    });

    describe('the second read', () => {
      let writer: ReturnType<typeof attachEscapeHatchAuditWriter>;
      const scopes = async () => {
        await writer.flush();
        const [row] = await sql<{ n: string }>(
          `select coalesce(sum(("state_after"->>'occurrences')::int), 0)::text as "n" from "audit_log_entries"
            where "action" = 'tenant.escape_hatch' and "state_after"->>'reason' like 'projects: linked records%'`,
        );
        return Number(row!.n);
      };

      beforeAll(() => {
        writer = attachEscapeHatchAuditWriter({ em: () => h.orm.em.fork() as EntityManager, flushIntervalMs: 3_600_000, log: () => undefined });
      });

      afterAll(async () => {
        await writer.detach();
      });

      it.each([
        { case: 'an open that gets every linked record', reader: () => rep.cookies, deleteNewer: false },
        { case: 'an open at full reach under everyone, a quote deleted', reader: () => PROJECTS_ADMIN, deleteNewer: true },
      ])('is not entered by $case', async ({ reader, deleteNewer }) => {
        const { project: made, newer } = await projectWithTwoQuotes('Read once');
        if (deleteNewer) await sql(`delete from "quote_requests" where "id" = ?`, [newer.id]);
        const before = await scopes();
        await computedAs(made.id, reader());
        expect(await scopes()).toBe(before);
      });

      it('is entered once for a quote withheld from a limited reader', async () => {
        const { project: made, newer } = await projectWithTwoQuotes('Read twice');
        await sql(`update "quote_requests" set "organization_id" = ? where "id" = ?`, [await elsewhere(), newer.id]);
        const before = await scopes();
        await computedAs(made.id, rep.cookies);
        expect(await scopes()).toBe(before + 1);
      });
    });
  });

  describe('the subscribers (T043)', () => {
    const emit = (eventName: string, payload: Record<string, unknown>) =>
      h.eventBus.run(async () => {
        h.eventBus.emit(eventName as never, { eventId: randomUUID(), occurredAt: new Date().toISOString(), ...payload } as never);
      });

    type Announce = (recordId: string) => readonly [string, Record<string, unknown>];
    it.each<readonly [string, 'order' | 'quote', Announce]>([
      ['an order’s status', 'order', (orderId: string) => ['order.status_changed.v1', { orderId, organizationId: TEST_ORGANIZATION_ID, salesChannelId: randomUUID(), from: 'new', to: 'shipped' }] as const],
      ['a quote modified', 'quote', (rfqId: string) => ['rfq.modified.v1', { rfqId, revisionNumber: 2 }] as const],
      ['a quote approved', 'quote', (rfqId: string) => ['rfq.approved.v1', { rfqId }] as const],
      ['a quote canceled', 'quote', (rfqId: string) => ['rfq.canceled.v1', { rfqId, reason: null }] as const],
      ['a quote expired', 'quote', (rfqId: string) => ['rfq.expired.v1', { rfqId }] as const],
      ['a quote superseded', 'quote', (rfqId: string) => ['rfq.superseded.v1', { rfqId, supersededByRfqId: randomUUID(), organizationId: TEST_ORGANIZATION_ID }] as const],
      [
        'a quote moved to another branch',
        'quote',
        (rfqId: string) => ['rfq.parties_changed.v1', { rfqId, organizationId: TEST_ORGANIZATION_ID, previousOrganizationId: randomUUID(), changed: ['branch'] }] as const,
      ],
    ])('%s raises the counter of the project it is linked to, whatever the setting', async (_name, kind, event) => {
      const made = kind === 'order' ? await projectWithOrder(`Event: ${_name}`) : await projectWithQuote(`Event: ${_name}`);
      const recordId = 'orderId' in made ? made.orderId : made.quoteId;
      await setAutomaticValues(h, false);
      try {
        const before = (await stored(made.project.id)).value_revision;
        const [eventName, payload] = event(recordId);
        await emit(eventName, payload);
        expect((await stored(made.project.id)).value_revision).toBe(before + 1);
      } finally {
        await setAutomaticValues(h, true);
      }
    });

    it('a quote whose contact alone changed raises nothing', async () => {
      const { project: made, quoteId } = await projectWithQuote('Contact changed');
      const before = (await stored(made.id)).value_revision;
      await emit('rfq.parties_changed.v1', {
        rfqId: quoteId,
        organizationId: TEST_ORGANIZATION_ID,
        previousOrganizationId: TEST_ORGANIZATION_ID,
        changed: ['contact'],
      });
      expect((await stored(made.id)).value_revision).toBe(before);
    });

    it('a completed Organization merge raises the survivor’s projects', async () => {
      const survivorOrg = await seedCrmOrganization(h.em(), 'value merged survivor');
      const made = await project('Survivor’s project', [survivorOrg]);
      const before = (await stored(made.id)).value_revision;
      await emit('organization.merged.v1', {
        organizationId: survivorOrg,
        mergedOrganizationId: randomUUID(),
        mergeId: randomUUID(),
        mergedAt: new Date().toISOString(),
        source: null,
      });
      expect((await stored(made.id)).value_revision).toBe(before + 1);
    });

    it('a change made while the setting is off is taken by the first tick after it is turned on', async () => {
      const { project: made, orderId } = await projectWithOrder('Changed while off');
      await settle();
      await setAutomaticValues(h, false);
      try {
        await sql(`update "orders" set "status" = 'cancelled' where "id" = ?`, [orderId]);
        await emit('order.status_changed.v1', { orderId, organizationId: TEST_ORGANIZATION_ID, salesChannelId: randomUUID(), from: 'new', to: 'cancelled' });
        await tick();
        expect((await stored(made.id)).computed_source).toBe('orders');
      } finally {
        await setAutomaticValues(h, true);
      }
      await tick();
      expect(await stored(made.id)).toMatchObject({ computed_source: null, computed_amount: null });
    });

    describe('a record without a link', () => {
      let writer: ReturnType<typeof attachEscapeHatchAuditWriter>;

      beforeAll(() => {
        writer = attachEscapeHatchAuditWriter({
          em: () => h.orm.em.fork() as EntityManager,
          flushIntervalMs: 3_600_000,
          log: () => undefined,
        });
      });

      afterAll(async () => {
        await writer.detach();
      });

      it('touches no project and opens no system scope', async () => {
        // Another module's subscriber to the same events may open its own; this module's open none.
        const recorded = async () => {
          await writer.flush();
          const [row] = await sql<{ n: string }>(
            `select coalesce(sum(("state_after"->>'occurrences')::int), 0)::text as "n" from "audit_log_entries"
              where "action" = 'tenant.escape_hatch' and "state_after"->>'reason' like 'projects:%'`,
          );
          return Number(row!.n);
        };
        const revisions = async () => (await sql<{ total: string }>(`select sum("value_revision")::text as "total" from "projects"`))[0]!.total;
        const [scopes, total] = [await recorded(), await revisions()];
        const order = await seedCrmOrder(h.em());
        await emit('order.status_changed.v1', { orderId: order.id, organizationId: TEST_ORGANIZATION_ID, salesChannelId: randomUUID(), from: 'new', to: 'shipped' });
        await emit('rfq.modified.v1', { rfqId: randomUUID(), revisionNumber: 2 });
        expect(await revisions()).toBe(total);
        expect(await recorded()).toBe(scopes);
      });
    });
  });
});
