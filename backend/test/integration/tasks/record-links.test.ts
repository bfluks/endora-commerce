import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  RecordHistoryPageSchema,
  TaskContextLookupResponseSchema,
  TaskDetailResponseSchema,
  TaskLinkResponseSchema,
  TaskListResponseSchema,
  TaskRecordLookupResponseSchema,
  type TaskDetail,
  type TaskLink,
} from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { withModuleOff } from '../../helpers/off-state.js';
import { TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { OrganizationSalesRepAssignment } from '../../helpers/package-entities.js';
import { insertCompanyOrganization } from '../../helpers/organization-merge-conformance.js';
import {
  createCrmOpportunity,
  restoreDefaultCrmWorkflow,
  seedCrmAdmin,
  seedCrmOrder,
  seedCrmOrganization,
  seedCrmSalesRep,
  submitCrmQuoteRequest,
} from '../../helpers/seed-crm.js';

/**
 * Links from a Task to an Opportunity, an Order and a Quote Request
 * (`specs/165-task-management/` User Story 6, FR-031 – FR-033, research R-16;
 * quickstart US6 row).
 *
 * A link is validated when it is made — the record's owner present, the
 * caller holding the owner's read code, the record findable through its port
 * — and refused otherwise with 422 `TASK_LINK_INVALID`. Linking a record twice
 * is **idempotent**: the second call answers the existing link (200) and
 * records nothing. A link **does not narrow or widen who sees the Task**
 * (Q2 = A): a reader who may not read the record still sees the Task, with
 * the link unavailable. While the owner is off the link is unavailable and
 * kept; it is named again when the owner is back. Each link and unlink is in
 * the Task's history. `GET /tasks?linkedKind=&linkedId=` lists the visible
 * Tasks linked to one record — what the record's *Tasks* panel reads.
 *
 * The Project/Stage picker (scenario 3: a Task placed in a Project behaves as
 * in feature 163) reads `GET /tasks/lookups/contexts`, through each present
 * context owner's descriptor.
 */
describe('tasks — links to Opportunities, Orders and Quote Requests (US6)', () => {
  let h: BackendServerHandle;
  type Person = { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  /** Reads and writes Tasks and reads Orders and Quote Requests, but not CRM. */
  let noCrm: Person;
  /** Reads Tasks only. */
  let reader: Person;
  let order: { id: string; businessId: string | null };
  let quote: { id: string; businessId: string };
  let opportunity: { id: string; number: string };
  let project: { id: string; number: string; stageId: string };
  const admin = { b2b_session: 'stub-admin-session' };
  const API = '/api/v1/admin/tasks';
  const createdTasks: string[] = [];

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: unknown, cookies = admin) =>
    h.app.inject({
      method,
      url: `${API}${path}`,
      cookies,
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });

  function refusal(response: Awaited<ReturnType<typeof call>>, status: number, code: string): void {
    expect(response.statusCode, response.body).toBe(status);
    expect((response.json() as { error: { code: string } }).error.code).toBe(code);
  }

  async function create(body: Record<string, unknown>, cookies = admin): Promise<TaskDetail> {
    const response = await call('POST', '', body, cookies);
    expect(response.statusCode, response.body).toBe(201);
    const { data } = TaskDetailResponseSchema.parse(response.json());
    createdTasks.push(data.id);
    return data;
  }

  async function read(id: string, cookies = admin): Promise<TaskDetail> {
    const response = await call('GET', `/${id}`, undefined, cookies);
    expect(response.statusCode, response.body).toBe(200);
    return TaskDetailResponseSchema.parse(response.json()).data;
  }

  async function link(taskId: string, kind: string, id: string, cookies = admin): Promise<{ status: number; link: TaskLink }> {
    const response = await call('POST', `/${taskId}/links`, { kind, id }, cookies);
    expect([200, 201], response.body).toContain(response.statusCode);
    return { status: response.statusCode, link: TaskLinkResponseSchema.parse(response.json()).data };
  }

  async function history(id: string): Promise<Array<{ action: string; before: unknown; after: unknown }>> {
    const response = await call('GET', `/${id}/history?limit=50`);
    expect(response.statusCode, response.body).toBe(200);
    return RecordHistoryPageSchema.parse(response.json()).data;
  }

  async function linkedTo(kind: string, id: string, cookies = admin): Promise<string[]> {
    const response = await call('GET', `?linkedKind=${kind}&linkedId=${id}&limit=100`, undefined, cookies);
    expect(response.statusCode, response.body).toBe(200);
    return TaskListResponseSchema.parse(response.json()).items.map((task) => task.id);
  }

  const storedLinks = async (taskId: string): Promise<string[]> =>
    (
      (await h
        .em()
        .getConnection()
        .execute(`select "record_kind", "record_id" from "task_record_links" where "task_id" = ?`, [taskId])) as Array<{
        record_kind: string;
        record_id: string;
      }>
    )
      .map((row) => `${row.record_kind}:${row.record_id}`)
      .sort();

  const unavailable = (kind: string, recordId: string) =>
    expect.objectContaining({ kind, recordId, available: false, label: null, url: null });

  beforeAll(async () => {
    h = await setupBackendServer();
    await restoreDefaultCrmWorkflow(h.em());
    noCrm = await seedCrmAdmin(h.em(), 'links-no-crm', ['tasks:read', 'tasks:write', 'orders:read', 'rfqs:handle']);
    reader = await seedCrmAdmin(h.em(), 'links-reader', ['tasks:read']);
    order = await seedCrmOrder(h.em());
    quote = await submitCrmQuoteRequest(h);
    opportunity = await createCrmOpportunity(h, { title: 'Linked deal', organizationId: TEST_ORGANIZATION_ID });
    const projectResponse = await h.app.inject({
      method: 'POST',
      url: '/api/v1/admin/projects',
      cookies: admin,
      payload: {
        title: 'Linked project picker',
        organizationIds: [],
        stages: [{ name: 'Survey', color: '#3b82f6', plannedDurationDays: 1 }],
      },
    });
    expect(projectResponse.statusCode, projectResponse.body).toBe(201);
    const created = (projectResponse.json() as { data: { id: string; number: string; stages: Array<{ id: string }> } })
      .data;
    project = { id: created.id, number: created.number, stageId: created.stages[0]!.id };
  });

  afterAll(async () => {
    for (const person of [noCrm, reader]) person?.undo();
    const connection = h.em().getConnection();
    if (createdTasks.length > 0) {
      await connection.execute(`delete from "tasks" where "id" = any(?::uuid[])`, [`{${createdTasks.join(',')}}`]);
    }
    if (project) await connection.execute(`delete from "projects" where "id" = ?`, [project.id]);
    if (opportunity) await connection.execute(`delete from "crm_opportunities" where "id" = ?`, [opportunity.id]);
    await restoreDefaultCrmWorkflow(h.em());
    await teardownBackendServer(h);
  });

  it('links a new Task to an Opportunity, an Order and a Quote Request, each shown named, with its address', async () => {
    const task = await create({
      title: 'Follow up the deal',
      links: [
        { kind: 'quote_request', id: quote.id },
        { kind: 'order', id: order.id },
        { kind: 'opportunity', id: opportunity.id },
        // The same record twice is one link.
        { kind: 'order', id: order.id },
      ],
    });
    expect(task.links.map((l) => [l.kind, l.recordId, l.available, l.label, l.url])).toEqual([
      ['opportunity', opportunity.id, true, opportunity.number, `/crm/opportunities/${opportunity.id}`],
      ['order', order.id, true, order.businessId, `/orders/${order.id}`],
      ['quote_request', quote.id, true, quote.businessId, `/quote-requests/${quote.id}`],
    ]);
    expect(await storedLinks(task.id)).toEqual(
      [`opportunity:${opportunity.id}`, `order:${order.id}`, `quote_request:${quote.id}`].sort(),
    );
    const [creation] = (await history(task.id)).filter((entry) => entry.action === 'tasks.task.create');
    expect(creation?.after).toMatchObject({
      links: [
        { kind: 'quote_request', recordId: quote.id },
        { kind: 'order', recordId: order.id },
        { kind: 'opportunity', recordId: opportunity.id },
      ],
    });
  });

  it('links and unlinks an existing Task — idempotently — and records each in its history', async () => {
    const task = await create({ title: 'Linked later' });
    const first = await link(task.id, 'order', order.id);
    expect(first.status).toBe(201);
    expect(first.link).toMatchObject({ kind: 'order', recordId: order.id, available: true, label: order.businessId });
    const again = await link(task.id, 'order', order.id);
    expect(again.status).toBe(200);
    expect(again.link.id).toBe(first.link.id);
    expect((await read(task.id)).links.map((l) => l.id)).toEqual([first.link.id]);

    const removed = await call('DELETE', `/${task.id}/links/${first.link.id}`);
    expect(removed.statusCode, removed.body).toBe(204);
    expect((await read(task.id)).links).toEqual([]);
    refusal(await call('DELETE', `/${task.id}/links/${first.link.id}`), 404, 'NOT_FOUND');

    const entries = (await history(task.id)).filter((entry) => entry.action.startsWith('tasks.task.'));
    const linkEntries = entries.filter((e) => e.action === 'tasks.task.link' || e.action === 'tasks.task.unlink');
    // Newest first: one link, one unlink — the second link call recorded nothing.
    expect(linkEntries.map((e) => [e.action, e.before, e.after])).toEqual([
      ['tasks.task.unlink', { link: { kind: 'order', recordId: order.id } }, { link: null }],
      ['tasks.task.link', { link: null }, { link: { kind: 'order', recordId: order.id } }],
    ]);
  });

  it('refuses a record that does not exist, of any kind — 422 TASK_LINK_INVALID — and creates nothing', async () => {
    const task = await create({ title: 'Nothing to link' });
    for (const kind of ['opportunity', 'order', 'quote_request']) {
      refusal(await call('POST', `/${task.id}/links`, { kind, id: randomUUID() }), 422, 'TASK_LINK_INVALID');
    }
    const before = await h.em().getConnection().execute(`select count(*)::int as n from "tasks"`);
    refusal(
      await call('POST', '', { title: 'Never made', links: [{ kind: 'order', id: randomUUID() }] }),
      422,
      'TASK_LINK_INVALID',
    );
    expect(await h.em().getConnection().execute(`select count(*)::int as n from "tasks"`)).toEqual(before);
    expect(await storedLinks(task.id)).toEqual([]);
  });

  it('refuses a record the caller may not read — no crm:read — with the same 422', async () => {
    const task = await create({ title: 'Not my deal', assigneeIds: [] }, noCrm.cookies);
    refusal(
      await call('POST', `/${task.id}/links`, { kind: 'opportunity', id: opportunity.id }, noCrm.cookies),
      422,
      'TASK_LINK_INVALID',
    );
    refusal(
      await call('POST', '', { title: 'Not my deal either', links: [{ kind: 'opportunity', id: opportunity.id }] }, noCrm.cookies),
      422,
      'TASK_LINK_INVALID',
    );
    // What they may read, they may link.
    expect((await link(task.id, 'order', order.id, noCrm.cookies)).status).toBe(201);
  });

  it('issue #3238 — names a linked Quote Request to rfqs:read; linking one, and its picker, still ask for rfqs:handle', async () => {
    const quoteViewer = await seedCrmAdmin(h.em(), 'links-quote-viewer', ['tasks:read', 'tasks:write', 'rfqs:read']);
    try {
      const linked = await create({ title: 'About a quote', links: [{ kind: 'quote_request', id: quote.id }] });
      const seen = await read(linked.id, quoteViewer.cookies);
      expect(seen.links.map((l) => [l.kind, l.recordId, l.available, l.label])).toEqual([
        ['quote_request', quote.id, true, quote.businessId],
      ]);

      const own = await create({ title: 'Mine, no quote', assigneeIds: [] }, quoteViewer.cookies);
      refusal(
        await call('POST', `/${own.id}/links`, { kind: 'quote_request', id: quote.id }, quoteViewer.cookies),
        422,
        'TASK_LINK_INVALID',
      );
      const lookup = async (query: string) => {
        const response = await call('GET', `/lookups/records?kind=quote_request&${query}`, undefined, quoteViewer.cookies);
        expect(response.statusCode, response.body).toBe(200);
        return TaskRecordLookupResponseSchema.parse(response.json()).data.map((option) => option.id);
      };
      // The link picker offers no Quote Request to a reader who may not link one.
      expect(await lookup(`q=${quote.businessId}`)).toEqual([]);
      expect(await lookup(`q=${quote.businessId}&purpose=link`)).toEqual([]);
      expect(await lookup(`id=${quote.id}&purpose=link`)).toEqual([]);

      // Filtering the list by a linked Quote Request is reading it: offered, named and listed.
      expect(await lookup(`q=${quote.businessId}&purpose=filter`)).toEqual([quote.id]);
      expect(await lookup(`id=${quote.id}&purpose=filter`)).toEqual([quote.id]);
      expect(await linkedTo('quote_request', quote.id, quoteViewer.cookies)).toContain(linked.id);
    } finally {
      quoteViewer.undo();
    }
  });

  it('refuses a reader without tasks:write (403), and a Task the caller may not see (404)', async () => {
    const task = await create({ title: 'Read only' });
    refusal(await call('POST', `/${task.id}/links`, { kind: 'order', id: order.id }, reader.cookies), 403, 'FORBIDDEN');
    refusal(await call('POST', `/${randomUUID()}/links`, { kind: 'order', id: order.id }), 404, 'TASK_NOT_FOUND');
    refusal(await call('POST', `/${task.id}/links`, { kind: 'project', id: project.id }), 400, 'VALIDATION_FAILED');
  });

  it('leaves the Task visible to a reader who may not read the record, with the link unavailable (Q2 = A)', async () => {
    const task = await create({ title: 'Visible anyway', links: [{ kind: 'opportunity', id: opportunity.id }] });
    const response = await call('GET', `/${task.id}`, undefined, noCrm.cookies);
    expect(response.statusCode, response.body).toBe(200);
    const seen = TaskDetailResponseSchema.parse(response.json()).data;
    expect(seen.links).toEqual([unavailable('opportunity', opportunity.id)]);
    expect(response.body).not.toContain(opportunity.number);
    // The link widens nothing either: the record's Tasks are listed by visibility alone.
    expect(await linkedTo('opportunity', opportunity.id, noCrm.cookies)).toContain(task.id);
  });

  it('lists the visible Tasks linked to one record — and not a private Task the reader may not see', async () => {
    const shown = await create({ title: 'On the order', links: [{ kind: 'order', id: order.id }] });
    const hidden = await create({ title: 'Private on the order', links: [{ kind: 'order', id: order.id }] });
    await h.em().getConnection().execute(`update "tasks" set "is_private" = true where "id" = ?`, [hidden.id]);
    const elsewhere = await create({ title: 'Not on the order' });
    const forReader = await linkedTo('order', order.id, reader.cookies);
    expect(forReader).toContain(shown.id);
    expect(forReader).not.toContain(hidden.id);
    expect(forReader).not.toContain(elsewhere.id);
  });

  it('shows a link unavailable while CRM is off, keeps it, refuses a new one, and names it again when CRM is back', async () => {
    const task = await create({ title: 'Deal while off', links: [{ kind: 'opportunity', id: opportunity.id }] });
    const spare = await create({ title: 'Spare' });
    await withModuleOff('crm', 'deactivated', async () => {
      expect((await read(task.id)).links).toEqual([unavailable('opportunity', opportunity.id)]);
      refusal(
        await call('POST', `/${spare.id}/links`, { kind: 'opportunity', id: opportunity.id }),
        422,
        'TASK_LINK_INVALID',
      );
      expect(await storedLinks(task.id)).toEqual([`opportunity:${opportunity.id}`]);
    });
    expect((await read(task.id)).links).toEqual([
      expect.objectContaining({ kind: 'opportunity', available: true, label: opportunity.number }),
    ]);
  });

  it('lets a link of a switched-off owner be removed', async () => {
    const task = await create({ title: 'Removed while off', links: [{ kind: 'quote_request', id: quote.id }] });
    const [only] = (await read(task.id)).links;
    await withModuleOff('quote_requests', 'deactivated', async () => {
      expect((await read(task.id)).links).toEqual([unavailable('quote_request', quote.id)]);
      const removed = await call('DELETE', `/${task.id}/links/${only!.id}`);
      expect(removed.statusCode, removed.body).toBe(204);
    });
    expect(await storedLinks(task.id)).toEqual([]);
  });

  it('refuses another Task’s link id, and a malformed one — 404', async () => {
    const one = await create({ title: 'One', links: [{ kind: 'order', id: order.id }] });
    const two = await create({ title: 'Two' });
    const [theirs] = (await read(one.id)).links;
    refusal(await call('DELETE', `/${two.id}/links/${theirs!.id}`), 404, 'NOT_FOUND');
    refusal(await call('DELETE', `/${two.id}/links/not-a-uuid`), 404, 'NOT_FOUND');
    expect(await storedLinks(one.id)).toEqual([`order:${order.id}`]);
  });

  // `specs/226-department-tasks/` User Story 1, FR-001 – FR-003, FR-060, R13 — an
  // Organization is linked and named only to a reader holding `customers:read` or
  // `customers:manage` who reaches it, while it is live; every other case answers
  // alike, and its name reaches nobody else: not the answer, the error, the
  // history or the audit row.
  describe('links to an Organization (226 User Story 1)', () => {
    const sql = <T = unknown>(statement: string, params: unknown[] = []) =>
      h.em().fork().getConnection().execute(statement, params) as Promise<T>;
    const nameOf = async (id: string): Promise<string> =>
      (await sql<Array<{ name: string }>>(`select "name" from "organizations" where "id" = ?`, [id]))[0]!.name;
    const auditRows = async (taskId: string): Promise<string[]> =>
      (
        await sql<Array<{ action: string; state: string }>>(
          `select "action", coalesce("state_before"::text, '') || coalesce("state_after"::text, '') as "state"
             from "audit_log_entries" where "object_id" = ? order by "acted_at", "id"`,
          [taskId],
        )
      ).map((row) => `${row.action} ${row.state}`);

    let customerReader: Person;
    let customerWriter: Person;

    beforeAll(async () => {
      customerReader = await seedCrmAdmin(h.em(), 'links-customers-read', ['tasks:read', 'customers:read']);
      customerWriter = await seedCrmAdmin(h.em(), 'links-customers-manage', ['tasks:read', 'tasks:write', 'customers:manage']);
    });

    afterAll(() => {
      for (const person of [customerReader, customerWriter]) person?.undo();
    });

    it('links an Organization once — a second link changes nothing — and names it with its address', async () => {
      const organization = await insertCompanyOrganization(h, 'Linked customer');
      const name = await nameOf(organization);
      const task = await create({ title: 'Call the customer' });
      const first = await link(task.id, 'organization', organization);
      expect(first.status).toBe(201);
      expect(first.link).toMatchObject({
        kind: 'organization',
        recordId: organization,
        available: true,
        label: name,
        url: `/organizations/${organization}`,
      });
      const again = await link(task.id, 'organization', organization);
      expect(again.status).toBe(200);
      expect(again.link.id).toBe(first.link.id);
      expect(await storedLinks(task.id)).toEqual([`organization:${organization}`]);
      const linkEntries = (await history(task.id)).filter((entry) => entry.action === 'tasks.task.link');
      expect(linkEntries.map((entry) => [entry.before, entry.after])).toEqual([
        [{ link: null }, { link: { kind: 'organization', recordId: organization } }],
      ]);

      // Created with the link: one link, named, and the create entry names it by kind and id.
      const created = await create({
        title: 'Created on the customer',
        links: [
          { kind: 'organization', id: organization },
          { kind: 'organization', id: organization },
        ],
      });
      expect(created.links.map((l) => [l.kind, l.recordId, l.available, l.label])).toEqual([
        ['organization', organization, true, name],
      ]);
      expect((await history(created.id)).find((entry) => entry.action === 'tasks.task.create')?.after).toMatchObject({
        links: [{ kind: 'organization', recordId: organization }],
      });
      for (const id of [task.id, created.id]) {
        const rows = await auditRows(id);
        expect(rows.some((row) => row.includes(organization))).toBe(true);
        expect(rows.filter((row) => row.includes(name))).toEqual([]);
      }
    });

    it('answers the same 422 for a missing, a deleted, a merged-away, an out-of-reach and an unreadable Organization — and writes nothing', async () => {
      const codes = ['tasks:read', 'tasks:write', 'customers:read'];
      const live = await insertCompanyOrganization(h, 'Reachable');
      const deleted = await insertCompanyOrganization(h, 'Deleted');
      await sql(`update "organizations" set "deleted_at" = now() where "id" = ?`, [deleted]);
      const merged = await insertCompanyOrganization(h, 'Merged away');
      await sql(
        `update "organizations" set "deleted_at" = now(), "merged_into_organization_id" = ?, "merged_at" = now() where "id" = ?`,
        [live, merged],
      );
      // Somebody else looks after this one, so a representative does not reach it.
      const elsewhere = await seedCrmOrganization(h.em(), 'links org elsewhere');
      const own = await insertCompanyOrganization(h, 'Rep own');
      const rep = await seedCrmSalesRep(h.em(), [own], codes);
      try {
        const cases: Array<[string, string, Person['cookies']]> = [
          ['missing', randomUUID(), admin],
          ['deleted', deleted, admin],
          ['merged away', merged, admin],
          ['out of reach', elsewhere, rep.cookies],
          ['unreadable', live, noCrm.cookies],
        ];
        // Everything but the request's own id.
        const answerOf = (response: Awaited<ReturnType<typeof call>>) => {
          const { requestId: _requestId, ...rest } = (response.json() as { error: Record<string, unknown> }).error;
          return rest;
        };
        const answers: unknown[] = [];
        for (const [label, id, cookies] of cases) {
          const task = await create({ title: `Not linkable: ${label}` }, cookies);
          const linked = await call('POST', `/${task.id}/links`, { kind: 'organization', id }, cookies);
          refusal(linked, 422, 'TASK_LINK_INVALID');
          answers.push(answerOf(linked));
          const before = await sql(`select count(*)::int as n from "tasks"`);
          const created = await call('POST', '', { title: `Never made: ${label}`, links: [{ kind: 'organization', id }] }, cookies);
          refusal(created, 422, 'TASK_LINK_INVALID');
          answers.push(answerOf(created));
          expect(await sql(`select count(*)::int as n from "tasks"`), label).toEqual(before);
          expect(await storedLinks(task.id), label).toEqual([]);
          expect(linked.body, label).not.toContain(await nameOf(id).catch(() => '\u0000'));
        }
        expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);

        // The controls: each of them links what they may read.
        const forRep = await create({ title: 'The representative’s own' }, rep.cookies);
        expect((await link(forRep.id, 'organization', own, rep.cookies)).status).toBe(201);
        const forWriter = await create({ title: 'The customer manager’s' }, customerWriter.cookies);
        expect((await link(forWriter.id, 'organization', live, customerWriter.cookies)).status).toBe(201);
      } finally {
        rep.undo();
        await h.em().nativeDelete(OrganizationSalesRepAssignment, { adminUserId: rep.adminUserId });
      }
    });

    it('refuses the 21st link of a Task and still answers a record it already holds', async () => {
      const organizations: string[] = [];
      for (let n = 0; n < 21; n += 1) organizations.push(await insertCompanyOrganization(h, `Twenty ${n}`));
      const task = await create({
        title: 'Linked to twenty',
        links: organizations.slice(0, 20).map((id) => ({ kind: 'organization', id })),
      });
      expect(task.links).toHaveLength(20);
      const full = await call('POST', `/${task.id}/links`, { kind: 'organization', id: organizations[20] });
      refusal(full, 422, 'TASK_LINK_INVALID');
      // Told apart from a record that cannot be linked: the limit travels with the refusal.
      expect((full.json() as { error: { details?: unknown } }).error.details).toEqual({ code: 'links_full', max: 20 });
      refusal(await call('POST', `/${task.id}/links`, { kind: 'order', id: order.id }), 422, 'TASK_LINK_INVALID');
      expect((await link(task.id, 'organization', organizations[0]!)).status).toBe(200);
      expect(await storedLinks(task.id)).toHaveLength(20);
    });

    it('shows a link unavailable, without the name, to a reader who may not read the Organization; a reader who may sees it', async () => {
      const organization = await insertCompanyOrganization(h, 'Private customer name');
      const name = await nameOf(organization);
      const task = await create({ title: 'About a customer', links: [{ kind: 'organization', id: organization }] });
      const response = await call('GET', `/${task.id}`, undefined, reader.cookies);
      expect(response.statusCode, response.body).toBe(200);
      expect(TaskDetailResponseSchema.parse(response.json()).data.links).toEqual([unavailable('organization', organization)]);
      expect(response.body).not.toContain(name);
      for (const person of [customerReader, customerWriter]) {
        expect((await read(task.id, person.cookies)).links).toEqual([
          expect.objectContaining({ kind: 'organization', recordId: organization, available: true, label: name }),
        ]);
      }
    });

    it('lets one who cannot read the Organization remove its link, and records the kind and id without the name', async () => {
      const organization = await insertCompanyOrganization(h, 'Unlinked customer');
      const name = await nameOf(organization);
      const task = await create({ title: 'Unlink me', links: [{ kind: 'organization', id: organization }] }, admin);
      const [only] = (await read(task.id)).links;
      const removed = await call('DELETE', `/${task.id}/links/${only!.id}`, undefined, noCrm.cookies);
      expect(removed.statusCode, removed.body).toBe(204);
      expect(await storedLinks(task.id)).toEqual([]);
      const unlinkEntries = (await history(task.id)).filter((entry) => entry.action === 'tasks.task.unlink');
      expect(unlinkEntries.map((entry) => [entry.before, entry.after])).toEqual([
        [{ link: { kind: 'organization', recordId: organization } }, { link: null }],
      ]);
      expect((await auditRows(task.id)).filter((row) => row.includes(name))).toEqual([]);
    });

    it('offers a personal Organization in the picker, marked as a private customer, only to a reader who may read it (FR-060)', async () => {
      const personal = await insertCompanyOrganization(h, 'Private customer');
      // The fixture writes the row straight to its table, so the search column is filled here.
      await sql(
        `update "organizations" set "is_personal" = true, "tax_id" = null, "personal_account_id" = ?, "name_search" = lower("name") where "id" = ?`,
        [randomUUID(), personal],
      );
      const name = await nameOf(personal);
      const offered = async (cookies: Person['cookies']) => {
        const response = await call('GET', `/lookups/records?kind=organization&q=${encodeURIComponent(name)}`, undefined, cookies);
        expect(response.statusCode, response.body).toBe(200);
        return TaskRecordLookupResponseSchema.parse(response.json()).data;
      };
      expect(await offered(customerReader.cookies)).toEqual([{ id: personal, label: name, personal: true }]);
      expect(await offered(reader.cookies)).toEqual([]);
      const task = await create({ title: 'For a private customer', links: [{ kind: 'organization', id: personal }] });
      expect(task.links).toEqual([expect.objectContaining({ kind: 'organization', recordId: personal, available: true, label: name })]);
    });

    it('names an Organization to a sales representative exactly when GET /organizations/:id answers them 200', async () => {
      const own = await insertCompanyOrganization(h, 'Rep book');
      const nobodys = await insertCompanyOrganization(h, 'Nobody’s');
      const elsewhere = await seedCrmOrganization(h.em(), 'links rep elsewhere');
      const rep = await seedCrmSalesRep(h.em(), [own], ['tasks:read', 'customers:read']);
      try {
        const ids = [own, nobodys, elsewhere];
        const task = await create({ title: 'Three customers', links: ids.map((id) => ({ kind: 'organization', id })) });
        const links = (await read(task.id, rep.cookies)).links;
        const answered: Record<string, number> = {};
        for (const id of ids) {
          const screen = await h.app.inject({ method: 'GET', url: `/api/v1/admin/organizations/${id}`, cookies: rep.cookies });
          answered[id] = screen.statusCode;
          const shown = links.find((l) => l.recordId === id);
          expect(shown?.available, id).toBe(screen.statusCode === 200);
          expect(shown?.label ?? null, id).toBe(screen.statusCode === 200 ? await nameOf(id) : null);
        }
        // Both outcomes occur: two are in the representative's reach, one is not.
        expect(Object.values(answered).sort()).toEqual([200, 200, 404]);
      } finally {
        rep.undo();
        await h.em().nativeDelete(OrganizationSalesRepAssignment, { adminUserId: rep.adminUserId });
      }
    });
  });

  describe('the link picker — GET /tasks/lookups/records', () => {
    const records = async (kind: string, q: string, cookies = admin) => {
      const response = await call('GET', `/lookups/records?kind=${kind}&q=${encodeURIComponent(q)}`, undefined, cookies);
      expect(response.statusCode, response.body).toBe(200);
      return TaskRecordLookupResponseSchema.parse(response.json()).data;
    };

    it('offers the records of each kind by number, each only to its readers and while its owner is on', async () => {
      expect((await records('opportunity', opportunity.number)).map((o) => o.id)).toEqual([opportunity.id]);
      expect((await records('order', String(order.businessId))).map((o) => o.id)).toContain(order.id);
      expect((await records('quote_request', quote.businessId)).map((o) => o.id)).toEqual([quote.id]);
      expect(await records('opportunity', opportunity.number, noCrm.cookies)).toEqual([]);
      await withModuleOff('crm', 'deactivated', async () => {
        expect(await records('opportunity', opportunity.number)).toEqual([]);
      });
    });

    // Issue #502 — a reader filters the list by a linked record, so the lookup is
    // `tasks:read`; each kind is still its own readers'.
    const KINDS = ['opportunity', 'order', 'quote_request'] as const;
    const READ_CODE = { opportunity: 'crm:read', order: 'orders:read', quote_request: 'rfqs:handle' } as const;
    const target = (kind: (typeof KINDS)[number]) =>
      kind === 'opportunity'
        ? { id: opportunity.id, number: opportunity.number }
        : kind === 'order'
          ? { id: order.id, number: String(order.businessId) }
          : { id: quote.id, number: quote.businessId };
    const byId = async (kind: string, id: string, cookies = admin) => {
      const response = await call('GET', `/lookups/records?kind=${kind}&id=${id}`, undefined, cookies);
      expect(response.statusCode, response.body).toBe(200);
      return TaskRecordLookupResponseSchema.parse(response.json()).data;
    };

    it.each(KINDS)('gives a reader of Tasks without the right to read a record of the kind nothing: %s', async (kind) => {
      const { id, number } = target(kind);
      const others = KINDS.filter((other) => other !== kind).map((other) => READ_CODE[other]);
      const person = await seedCrmAdmin(h.em(), `links-not-${kind}`, ['tasks:read', ...others]);
      try {
        for (const cookies of [reader.cookies, person.cookies]) {
          expect(await records(kind, number, cookies)).toEqual([]);
          expect(await records(kind, '', cookies)).toEqual([]);
          expect(await byId(kind, id, cookies)).toEqual([]);
        }
      } finally {
        person.undo();
      }
    });

    it.each(KINDS)('names a record to a reader of Tasks and of the kind, by number and by id, without tasks:write: %s', async (kind) => {
      const { id, number } = target(kind);
      const person = await seedCrmAdmin(h.em(), `links-reads-${kind}`, ['tasks:read', READ_CODE[kind]]);
      try {
        expect((await records(kind, number, person.cookies)).map((o) => o.id)).toContain(id);
        expect(await byId(kind, id, person.cookies)).toEqual([expect.objectContaining({ id, label: number })]);
        expect(await byId(kind, randomUUID(), person.cookies)).toEqual([]);
      } finally {
        person.undo();
      }
    });

    it('names no record of an organization somebody else looks after to a sales representative', async () => {
      const codes = ['tasks:read', 'crm:read', 'orders:read', 'rfqs:handle'];
      const elsewhere = await seedCrmOrganization(h.em(), 'links elsewhere');
      // An organization nobody looks after is in everybody's reach (#305), so this one gets somebody.
      const owner = await seedCrmSalesRep(h.em(), [TEST_ORGANIZATION_ID], codes);
      const rep = await seedCrmSalesRep(h.em(), [elsewhere], codes);
      try {
        for (const kind of KINDS) {
          const { id, number } = target(kind);
          expect((await byId(kind, id, owner.cookies)).map((o) => o.id), kind).toEqual([id]);
          expect(await byId(kind, id, rep.cookies), kind).toEqual([]);
          expect((await records(kind, number, rep.cookies)).map((o) => o.id), kind).not.toContain(id);
        }
      } finally {
        for (const person of [owner, rep]) person.undo();
        await h.em().nativeDelete(OrganizationSalesRepAssignment, { adminUserId: owner.adminUserId });
      }
    });

    // `specs/226-department-tasks/` R13 — an Organization outside a sales
    // representative's reach is neither offered, nor named by id, nor carried by
    // the lookup of an Order of it; an administrator gets all three.
    it('leaves an Organization outside a sales representative’s reach out of the picker, the lookup by id and the prefill', async () => {
      const elsewhere = await seedCrmOrganization(h.em(), 'links reach elsewhere');
      const [row] = (await h.em().getConnection().execute(`select "name" from "organizations" where "id" = ?`, [elsewhere])) as Array<{
        name: string;
      }>;
      const name = row!.name;
      const elsewhereOrder = await seedCrmOrder(h.em(), { organizationId: elsewhere });
      const own = await insertCompanyOrganization(h, 'Links reach own');
      const rep = await seedCrmSalesRep(h.em(), [own], ['tasks:read', 'customers:read', 'orders:read']);
      try {
        const asRep = [
          await call('GET', `/lookups/records?kind=organization&q=${encodeURIComponent(name)}`, undefined, rep.cookies),
          await call('GET', `/lookups/records?kind=organization&id=${elsewhere}`, undefined, rep.cookies),
          await call('GET', `/lookups/records?kind=order&id=${elsewhereOrder.id}`, undefined, rep.cookies),
        ];
        for (const response of asRep) {
          expect(response.statusCode, response.body).toBe(200);
          expect(response.body).not.toContain(elsewhere);
          expect(response.body).not.toContain(name);
        }
        // The control: an administrator is offered it, named it by id, and gets it with the Order.
        expect((await records('organization', name)).map((o) => o.id)).toEqual([elsewhere]);
        expect(await byId('organization', elsewhere)).toEqual([expect.objectContaining({ id: elsewhere, label: name })]);
        expect(await byId('order', elsewhereOrder.id)).toEqual([
          expect.objectContaining({ id: elsewhereOrder.id, organization: { id: elsewhere, label: name, personal: false } }),
        ]);
      } finally {
        rep.undo();
        await h.em().nativeDelete(OrganizationSalesRepAssignment, { adminUserId: rep.adminUserId });
      }
    });

    // `specs/226-department-tasks/` FR-005, Q10 — the form opened from an Order, a
    // Quote Request or an Opportunity is prefilled with its Organization, which the
    // lookup of that one record answers to a reader who may read the Organization.
    it.each(KINDS)('answers the Organization of one %s by id to a reader who may read it, and leaves it out for one who may not', async (kind) => {
      const { id } = target(kind);
      const table = { opportunity: 'crm_opportunities', order: 'orders', quote_request: 'quote_requests' }[kind];
      const [row] = (await h
        .em()
        .getConnection()
        .execute(`select o."id", o."name" from "${table}" r join "organizations" o on o."id" = r."organization_id" where r."id" = ?`, [
          id,
        ])) as Array<{ id: string; name: string }>;
      const mayRead = await seedCrmAdmin(h.em(), `links-prefill-${kind}`, ['tasks:read', READ_CODE[kind], 'customers:read']);
      const mayNot = await seedCrmAdmin(h.em(), `links-prefill-not-${kind}`, ['tasks:read', READ_CODE[kind]]);
      try {
        expect(await byId(kind, id, mayRead.cookies)).toEqual([
          expect.objectContaining({ id, organization: { id: row!.id, label: row!.name, personal: false } }),
        ]);
        const [withheld] = await byId(kind, id, mayNot.cookies);
        expect(withheld).toMatchObject({ id });
        expect(withheld).not.toHaveProperty('organization');
        if (kind === 'opportunity') {
          await withModuleOff('crm', 'deactivated', async () => {
            expect(await byId(kind, id, mayRead.cookies)).toEqual([]);
          });
        }
      } finally {
        mayRead.undo();
        mayNot.undo();
      }
    });

    it('answers nothing by id while the owner is off, and refuses a search and an id together', async () => {
      await withModuleOff('crm', 'deactivated', async () => {
        expect(await byId('opportunity', opportunity.id)).toEqual([]);
      });
      expect((await call('GET', `/lookups/records?kind=order&q=a&id=${order.id}`)).statusCode).toBe(400);
      expect((await call('GET', `/lookups/records?kind=order&q=a&purpose=other`)).statusCode).toBe(400);
    });

    it('is for readers of Tasks, and linking stays a writer’s', async () => {
      const outsider = await seedCrmAdmin(h.em(), 'links-outsider', ['orders:read']);
      refusal(await call('GET', '/lookups/records?kind=order&q=', undefined, outsider.cookies), 403, 'FORBIDDEN');
      outsider.undo();
      const task = await create({ title: 'Not the reader’s to link' });
      refusal(await call('POST', `/${task.id}/links`, { kind: 'order', id: order.id }, reader.cookies), 403, 'FORBIDDEN');
    });
  });

  describe('the Project/Stage picker — GET /tasks/lookups/contexts (scenario 3)', () => {
    const contexts = async (q: string) => {
      const response = await call('GET', `/lookups/contexts?q=${encodeURIComponent(q)}`);
      expect(response.statusCode, response.body).toBe(200);
      return TaskContextLookupResponseSchema.parse(response.json()).data;
    };

    it('offers a Project with its Stages, and a Task placed there behaves as in feature 163', async () => {
      const found = await contexts(project.number);
      expect(found).toEqual([
        { contextType: 'project', id: project.id, label: expect.stringContaining(project.number), groups: [{ id: project.stageId, label: 'Survey' }] },
      ]);
      const task = await create({ title: 'Into the Project' });
      const placed = await call('PATCH', `/${task.id}`, {
        context: { contextType: 'project', contextId: project.id, contextGroupId: project.stageId },
      });
      expect(placed.statusCode, placed.body).toBe(200);
      expect(TaskDetailResponseSchema.parse(placed.json()).data.context).toMatchObject({
        type: 'project',
        id: project.id,
        groupId: project.stageId,
        groupLabel: 'Survey',
      });
    });

    it('offers nothing of a context owner that is off', async () => {
      await withModuleOff('projects', 'deactivated', async () => {
        expect(await contexts(project.number)).toEqual([]);
      });
    });
  });
});
