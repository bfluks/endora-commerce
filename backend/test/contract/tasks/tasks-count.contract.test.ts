import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TaskCountResponseSchema,
  TaskListResponseSchema,
  type TaskContextDescriptor,
  type TaskContextRegistryPort,
} from '@endora-commerce/contracts';
import {
  setupBackendServer,
  teardownBackendServer,
  type BackendServerHandle,
} from '../../helpers/test-server.js';
import { withModuleOff, type OffStateAxis } from '../../helpers/off-state.js';
import { getTenantContext } from '@endora-commerce/platform/tenancy';
import { insertCompanyOrganization } from '../../helpers/organization-merge-conformance.js';
import { seedCrmAdmin, seedCrmOrder } from '../../helpers/seed-crm.js';

/**
 * `GET /api/v1/admin/tasks/count`
 * (`specs/183-record-tab-contributions/contracts/task-count-api.md`, plan MR-A).
 *
 * The count is how many rows `GET /tasks` would answer under the same filters
 * for the same caller, across every page. The caller is a holder of
 * `tasks:read` alone, so the draft/private conjunct narrows it: another
 * admin's private Task and another admin's draft are left out, its own
 * private Task is not. A Task in a context the caller may not see is left out
 * as well — the same pre-filter as the list.
 *
 * Seven Tasks carry one token in their titles, so `q` scopes every request to
 * them; they are seeded in SQL, as `tasks-list.contract.test.ts` seeds its own.
 */
describe('tasks (contract) — GET /tasks/count (spec 183)', () => {
  let h: BackendServerHandle;
  let reader: Awaited<ReturnType<typeof seedCrmAdmin>>;
  let other: Awaited<ReturnType<typeof seedCrmAdmin>>;
  let nobody: Awaited<ReturnType<typeof seedCrmAdmin>>;
  let seer: Awaited<ReturnType<typeof seedCrmAdmin>>;
  const API = '/api/v1/admin/tasks';
  const token = `cnt${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const opportunity = randomUUID();
  const hiddenContext = randomUUID();
  const shownContext = randomUUID();
  const id = {
    open1: randomUUID(),
    open2: randomUUID(),
    open3: randomUUID(),
    done: randomUUID(),
    ownPrivate: randomUUID(),
    othersPrivate: randomUUID(),
    othersDraft: randomUUID(),
    hiddenContext: randomUUID(),
    shownContext: randomUUID(),
    unlinked: randomUUID(),
  };
  const organizationToken = `org${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let organization: string;
  const byOrganization = {
    direct: randomUUID(),
    directDone: randomUUID(),
    hidden: randomUUID(),
    viaOrder: randomUUID(),
    viaBranch: randomUUID(),
  };

  async function count(query: string, cookies = reader.cookies, search = token): Promise<number> {
    const response = await h.app.inject({ method: 'GET', url: `${API}/count?q=${search}&${query}`, cookies });
    expect(response.statusCode, `${query}: ${response.body}`).toBe(200);
    return TaskCountResponseSchema.parse(response.json()).data.count;
  }

  /** Every row the list answers the reader under `query`, two to a page. */
  async function listed(query: string, cookies = reader.cookies, search = token): Promise<string[]> {
    const out: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 20; guard += 1) {
      const response = await h.app.inject({
        method: 'GET',
        url: `${API}?q=${search}&${query}&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        cookies,
      });
      expect(response.statusCode, response.body).toBe(200);
      const page = TaskListResponseSchema.parse(response.json());
      out.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      if (!cursor) return out;
    }
    throw new Error('the list did not end');
  }

  beforeAll(async () => {
    h = await setupBackendServer();
    reader = await seedCrmAdmin(h.em(), 'tasks-count-reader', ['tasks:read']);
    other = await seedCrmAdmin(h.em(), 'tasks-count-other', ['tasks:read', 'tasks:write']);
    nobody = await seedCrmAdmin(h.em(), 'tasks-count-nobody', ['orders:read']);
    // A context type whose owner lets the caller see one record and not another.
    seer = await seedCrmAdmin(h.em(), 'tasks-count-seer', ['tasks:read']);
    // The seer sees the hidden context too: the control reader of a Task in it.
    const seen = (adminUserId: string | undefined): string[] =>
      adminUserId === seer.adminUserId ? [shownContext, hiddenContext] : [shownContext];
    const actor = () => {
      const current = getTenantContext()?.actor;
      return current?.kind === 'admin' ? current.id : undefined;
    };
    const probe: TaskContextDescriptor = {
      contextType: 'count_probe',
      ownerModuleId: 'crm',
      allVisibleContextIds: async () => seen(actor()),
      visibleContextIds: async (ids) => new Set(ids.filter((value) => seen(actor()).includes(value))),
      canSeeAs: async (adminUserId, value) => seen(adminUserId).includes(value),
      canChangeTasks: async () => false,
      describe: async (ids) =>
        new Map(
          ids
            .filter((value) => seen(actor()).includes(value))
            .map((value) => [value, { label: 'Probe record', href: `/probe/${value}`, groups: new Map() }]),
        ),
    };
    h.container.resolve<TaskContextRegistryPort>('taskContextRegistry').register(probe);

    const rows: Array<{
      id: string;
      status: string;
      creator: string;
      draft?: boolean;
      private?: boolean;
      context?: string;
      linked: boolean;
    }> = [
      { id: id.open1, status: 'todo', creator: other.adminUserId, linked: true },
      { id: id.open2, status: 'in_progress', creator: other.adminUserId, linked: true },
      { id: id.open3, status: 'todo', creator: reader.adminUserId, linked: true },
      { id: id.done, status: 'done', creator: other.adminUserId, linked: true },
      { id: id.ownPrivate, status: 'todo', creator: reader.adminUserId, private: true, linked: true },
      { id: id.othersPrivate, status: 'todo', creator: other.adminUserId, private: true, linked: true },
      { id: id.othersDraft, status: 'todo', creator: other.adminUserId, draft: true, linked: true },
      { id: id.hiddenContext, status: 'todo', creator: other.adminUserId, context: hiddenContext, linked: true },
      { id: id.shownContext, status: 'todo', creator: other.adminUserId, context: shownContext, linked: true },
      { id: id.unlinked, status: 'todo', creator: other.adminUserId, linked: false },
    ];
    const connection = h.orm.em.getConnection();
    let n = 0;
    for (const row of rows) {
      n += 1;
      await connection.execute(
        `insert into "tasks" ("id", "number", "title", "status", "is_draft", "is_private", "context_type", "context_id",
           "created_by_admin_user_id", "published_at", "created_at", "updated_at")
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())`,
        [
          row.id,
          `TSK-C${token}-${n}`,
          `${token} ${n}`,
          row.status,
          row.draft ?? false,
          row.private ?? false,
          row.context ? 'count_probe' : null,
          row.context ?? null,
          row.creator,
          row.draft ? null : new Date().toISOString(),
        ],
      );
      if (row.linked) {
        await connection.execute(
          `insert into "task_record_links" ("task_id", "record_kind", "record_id", "linked_by_admin_user_id") values (?, 'opportunity', ?, ?)`,
          [row.id, opportunity, row.creator],
        );
      }
    }

    // `specs/226-department-tasks/` FR-006 — an Organization, a branch of it and one
    // of its Orders, each linked to a Task of their own; one more linked to the
    // Organization sits in the hidden context.
    organization = await insertCompanyOrganization(h, 'Count customer');
    const branch = await insertCompanyOrganization(h, 'Count branch');
    await connection.execute(`update "organizations" set "parent_id" = ?, "path" = ? where "id" = ?`, [
      organization,
      `/${organization}/${branch}/`,
      branch,
    ]);
    const order = await seedCrmOrder(h.em().fork(), { organizationId: organization });
    const organizationRows: Array<[string, string, string, string | null]> = [
      [byOrganization.direct, 'organization', organization, null],
      [byOrganization.directDone, 'organization', organization, null],
      [byOrganization.hidden, 'organization', organization, hiddenContext],
      [byOrganization.viaOrder, 'order', order.id, null],
      [byOrganization.viaBranch, 'organization', branch, null],
    ];
    for (const [taskId, kind, recordId, context] of organizationRows) {
      n += 1;
      await connection.execute(
        `insert into "tasks" ("id", "number", "title", "status", "context_type", "context_id",
           "created_by_admin_user_id", "published_at", "created_at", "updated_at")
         values (?, ?, ?, ?, ?, ?, ?, now(), now(), now())`,
        [
          taskId,
          `TSK-O${organizationToken}-${n}`,
          `${organizationToken} ${n}`,
          taskId === byOrganization.directDone ? 'done' : 'todo',
          context ? 'count_probe' : null,
          context,
          other.adminUserId,
        ],
      );
      await connection.execute(
        `insert into "task_record_links" ("task_id", "record_kind", "record_id", "linked_by_admin_user_id") values (?, ?, ?, ?)`,
        [taskId, kind, recordId, other.adminUserId],
      );
    }
  });

  afterAll(async () => {
    const connection = h.orm.em.getConnection();
    await connection.execute(`delete from "tasks" where "id" = any(?::uuid[])`, [`{${Object.values(id).join(',')}}`]);
    await connection.execute(`delete from "tasks" where "id" = any(?::uuid[])`, [`{${Object.values(byOrganization).join(',')}}`]);
    reader.undo();
    other.undo();
    nobody.undo();
    seer.undo();
    await teardownBackendServer(h);
  });

  it('equals the list total across more than one page, for the same filters', async () => {
    for (const query of ['', `linkedKind=opportunity&linkedId=${opportunity}`, 'statusCategory=open', 'status=done']) {
      const rows = await listed(query);
      expect(await count(query), query).toBe(rows.length);
    }
    // More than one page of two, so the count is not a page length.
    expect(await count('')).toBeGreaterThan(2);
  });

  it("leaves out another admin's private Task, another admin's draft and a Task in a hidden context", async () => {
    const visible = await listed('');
    expect(visible).not.toContain(id.othersPrivate);
    expect(visible).not.toContain(id.othersDraft);
    expect(visible).not.toContain(id.hiddenContext);
    expect(visible).toContain(id.ownPrivate);
    expect(visible).toContain(id.shownContext);
    // open1, open2, open3, done, ownPrivate, shownContext, unlinked.
    expect(await count('')).toBe(7);
  });

  it("the Tasks tab's query: open Tasks linked to the opportunity", async () => {
    // open1, open2, open3, ownPrivate, shownContext — `done` and `unlinked` left out.
    expect(await count(`linkedKind=opportunity&linkedId=${opportunity}&statusCategory=open`)).toBe(5);
    expect(await count(`linkedKind=opportunity&linkedId=${opportunity}`)).toBe(6);
  });

  it('filtered by an Organization: exactly the Tasks linked to it, not those of its Order or branch (226 FR-006)', async () => {
    const query = `linkedKind=organization&linkedId=${organization}`;
    expect((await listed(query, reader.cookies, organizationToken)).sort()).toEqual(
      [byOrganization.direct, byOrganization.directDone].sort(),
    );
    expect(await count(query, reader.cookies, organizationToken)).toBe(2);
    // The Organization's tab counts its open ones.
    expect(await count(`${query}&statusCategory=open`, reader.cookies, organizationToken)).toBe(1);
  });

  it('leaves a Task on the Organization in a context the reader may not see out of list and count; a reader who sees it gets it', async () => {
    const query = `linkedKind=organization&linkedId=${organization}`;
    expect(await listed(query, reader.cookies, organizationToken)).not.toContain(byOrganization.hidden);
    expect((await listed(query, seer.cookies, organizationToken)).sort()).toEqual(
      [byOrganization.direct, byOrganization.directDone, byOrganization.hidden].sort(),
    );
    expect(await count(query, seer.cookies, organizationToken)).toBe(3);
  });

  it('an unknown record, status or tag matches nothing and is not refused', async () => {
    expect(await count(`linkedKind=opportunity&linkedId=${randomUUID()}`)).toBe(0);
    expect(await count('status=not_a_status')).toBe(0);
    expect(await count(`tagId=${randomUUID()}`)).toBe(0);
  });

  it('refuses a half-linked pair, paging and sorting — 400', async () => {
    for (const query of [`linkedKind=opportunity`, `linkedId=${opportunity}`, 'limit=10', 'cursor=abc', 'sort=title']) {
      const response = await h.app.inject({ method: 'GET', url: `${API}/count?${query}`, cookies: reader.cookies });
      expect(response.statusCode, `${query}: ${response.body}`).toBe(400);
    }
  });

  it('refuses a custom-field filter the list does not offer — 400', async () => {
    const response = await h.app.inject({
      method: 'GET',
      url: `${API}/count?customFieldFilters=${encodeURIComponent(JSON.stringify({ no_such_field: { in: ['x'] } }))}`,
      cookies: reader.cookies,
    });
    expect(response.statusCode, response.body).toBe(400);
    expect((response.json() as { error: { code: string } }).error.code).toBe('CUSTOM_FIELD_FILTER_UNAVAILABLE');
  });

  it('answers 401 without a session and 403 without tasks:read', async () => {
    expect((await h.app.inject({ method: 'GET', url: `${API}/count` })).statusCode).toBe(401);
    expect((await h.app.inject({ method: 'GET', url: `${API}/count`, cookies: nobody.cookies })).statusCode).toBe(403);
  });

  it('is a static segment, not read as a Task id by /:id', async () => {
    const response = await h.app.inject({ method: 'GET', url: `${API}/count`, cookies: reader.cookies });
    expect(response.statusCode, response.body).toBe(200);
    expect(TaskCountResponseSchema.safeParse(response.json()).success).toBe(true);
  });

  const AXES: readonly OffStateAxis[] = ['deactivated', 'platform-unavailable'];
  for (const axis of AXES) {
    it(`is absent while tasks is off (${axis}), and answers again after`, async () => {
      await withModuleOff('tasks', axis, async () => {
        const response = await h.app.inject({ method: 'GET', url: `${API}/count`, cookies: reader.cookies });
        expect(response.statusCode, response.body).toBe(503);
        expect((response.json() as { error: { code: string } }).error.code).toBe('MODULE_DISABLED');
      });
      expect(await count('')).toBe(7);
    });
  }
});
