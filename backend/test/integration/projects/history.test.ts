import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordHistoryPageSchema, type AuditReferenceRegistryPort, type ProjectDetail } from '@endora-commerce/contracts';
import { resolveTenantContext } from '@endora-commerce/platform/composition';
import { runWithTenantContext } from '../../../src/tenancy/tenant-context.js';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { seedCrmAdmin, seedCrmOrder, seedCrmOrganization, seedCrmSalesRep } from '../../helpers/seed-crm.js';
import {
  callProjects,
  createProject,
  deleteProjects,
  errorShape,
  getProject,
  setAutomaticValues,
  setProjectsVisibility,
  sweepValues,
} from './helpers.js';

/**
 * User Story 7 — a Project's change history (`specs/163-projects-and-tasks/`
 * FR-028, `contracts/admin-api.md` §2.4 `GET /projects/:id/history`).
 *
 * The audit log is the history: every Command about a Project is recorded
 * against `project` and its id. The page is newest first, cursor-paged and
 * capped; it is served to `projects:read`, and a Project the caller may not
 * see answers as one that does not exist.
 */
describe('projects — history (US7)', () => {
  let h: BackendServerHandle;
  type Person = { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  let reader: Person;
  let outsider: Person;
  let project: ProjectDetail;
  const created: string[] = [];

  const page = async (query: string, who: Person = reader) => {
    const response = await callProjects(h, 'GET', `/${project.id}/history${query}`, {
      cookies: who.cookies,
    });
    expect(response.statusCode, response.body).toBe(200);
    return RecordHistoryPageSchema.parse(response.json());
  };

  beforeAll(async () => {
    h = await setupBackendServer();
    await setProjectsVisibility(h, 'members');
    reader = await seedCrmAdmin(h.em(), 'hist-reader', ['projects:read']);
    outsider = await seedCrmAdmin(h.em(), 'hist-outsider', ['projects:read']);
    project = await createProject(h, {
      title: 'History',
      members: [{ adminUserId: reader.adminUserId, roleIds: [] }],
    });
    created.push(project.id);
    let version = project.version;
    for (const title of ['History 2', 'History 3']) {
      const response = await callProjects(h, 'PATCH', `/${project.id}`, {
        payload: { title, version },
      });
      expect(response.statusCode, response.body).toBe(200);
      version = (response.json().data as ProjectDetail).version;
    }
    expect(
      (
        await callProjects(h, 'POST', `/${project.id}/comments`, {
          payload: { kind: 'note', body: 'A note.' },
        })
      ).statusCode,
    ).toBe(201);
  });

  afterAll(async () => {
    for (const p of [reader, outsider]) p?.undo();
    await deleteProjects(h, created);
    await teardownBackendServer(h);
  });

  it('lists every Command about the Project, newest first, naming who', async () => {
    const all = await page('?limit=50');
    expect(all.data.map((entry) => entry.action)).toEqual([
      'projects.project.note_add',
      'projects.project.update',
      'projects.project.update',
      'projects.project.create',
    ]);
    expect(all.data[1]?.after).toMatchObject({ title: 'History 3' });
    expect(all.data[0]?.actor).toMatchObject({ kind: 'admin' });
    expect(all.pagination).toMatchObject({ hasMore: false, cursor: null });
    expect(all.truncated).toBe(false);
  });

  it('names the caller that asked for a write, of a new entry and of one recorded before 0.116.0 (issue #2720)', async () => {
    const [newest, older] = (await page('?limit=50')).data;
    const db = h.em().getConnection();
    await db.execute(`update "audit_log_entries" set "caller_source" = 'erp.sync' where "id" = ?`, [newest!.id]);
    await db.execute(`update "audit_log_entries" set "state_after" = "state_after" || '{"source":"erp.old"}'::jsonb where "id" = ?`, [older!.id]);

    const { data } = await page('?limit=50');
    expect(data.map((entry) => entry.callerSource)).toEqual(['erp.sync', 'erp.old', null, null]);
    expect(data[1]?.after).not.toHaveProperty('source');
  });

  it('pages by cursor', async () => {
    const first = await page('?limit=3');
    expect(first.data).toHaveLength(3);
    expect(first.pagination.hasMore).toBe(true);
    const second = await page(`?limit=3&cursor=${encodeURIComponent(first.pagination.cursor!)}`);
    expect(second.data.map((entry) => entry.action)).toEqual(['projects.project.create']);
    expect(second.pagination.hasMore).toBe(false);
    const refused = await callProjects(h, 'GET', `/${project.id}/history?cursor=not-ours`, {
      cookies: reader.cookies,
    });
    expect(refused.statusCode, refused.body).toBe(400);
  });

  it('an audit row about the Project is labelled for a reader who may see it, and for nobody else', async () => {
    const registry = h.container.resolve<AuditReferenceRegistryPort>('auditReferenceRegistry');
    expect(registry.owners()).toContain('projects');
    const as = <T>(adminUserId: string, body: () => Promise<T>) =>
      runWithTenantContext(
        resolveTenantContext({ kind: 'admin', adminUserId }, { allowAll: true, allowedOrganizationIds: [] }),
        body,
      );
    const seen = await as(reader.adminUserId, () => registry.resolve('project', [project.id]));
    expect(seen.get(project.id)).toEqual({
      id: project.id,
      label: `${project.number} History 3`,
      url: `/projects/${project.id}`,
    });
    const hidden = await as(outsider.adminUserId, () => registry.resolve('project', [project.id]));
    expect(hidden.has(project.id)).toBe(false);
  });

  it('a Project the caller may not see answers as one that does not exist', async () => {
    const hidden = await callProjects(h, 'GET', `/${project.id}/history`, {
      cookies: outsider.cookies,
    });
    const none = await callProjects(h, 'GET', `/${randomUUID()}/history`, {
      cookies: outsider.cookies,
    });
    expect(hidden.statusCode, hidden.body).toBe(404);
    expect(errorShape(hidden.body)).toEqual(errorShape(none.body));
  });

  describe('what the audit trail keeps, and what a reader is served (T144 F4)', () => {
    let orgA: string;
    let orgB: string;
    let rep: Person;
    let audited: ProjectDetail;

    beforeAll(async () => {
      orgA = await seedCrmOrganization(h.em(), `History A ${randomUUID().slice(0, 8)}`);
      orgB = await seedCrmOrganization(h.em(), `History B ${randomUUID().slice(0, 8)}`);
      rep = await seedCrmSalesRep(h.em(), [orgA], ['projects:read']);
      audited = await createProject(h, {
        title: 'Audited value',
        organizationIds: [orgA, orgB],
        visibility: 'everyone',
        value: { amount: '1234.56', currency: 'PLN' },
      });
      created.push(audited.id);
      const edited = await callProjects(h, 'PATCH', `/${audited.id}`, {
        payload: { value: { amount: '987.65', currency: 'PLN' }, version: audited.version },
      });
      expect(edited.statusCode, edited.body).toBe(200);
      // Organization B goes: the Project is now in the representative's reach.
      const narrowed = await callProjects(h, 'PUT', `/${audited.id}/organizations`, { payload: { organizationIds: [orgA] } });
      expect(narrowed.statusCode, narrowed.body).toBe(200);
    });

    afterAll(() => rep?.undo());

    it('the platform audit log holds no amount — only that the value changed', async () => {
      const rows = (await h
        .em()
        .getConnection()
        .execute(`select "action", "state_before", "state_after" from "audit_log_entries" where "object_id" = ?`, [
          audited.id,
        ])) as Array<{ action: string; state_before: unknown; state_after: unknown }>;
      const text = JSON.stringify(rows);
      // The full decimal, not its digits: a bare '987' also occurs by chance inside
      // the random UUIDs serialised in these rows.
      expect(text).not.toContain('1234.56');
      expect(text).not.toContain('987.65');
      expect(text).not.toContain('valueAmount');
      const create = rows.find((row) => row.action === 'projects.project.create');
      const update = rows.find((row) => row.action === 'projects.project.update');
      // The title is a value too (owner ruling O-1, 2026-11-10).
      expect(create?.state_after).toMatchObject({ changedFields: ['title', 'value'] });
      expect(update?.state_after).toMatchObject({ changedFields: ['value'] });
    });

    it('the Project’s history shows the value a create set and a change replaced, from its own store (T145, #470)', async () => {
      const response = await callProjects(h, 'GET', `/${audited.id}/history?limit=50`, { cookies: rep.cookies });
      expect(response.statusCode, response.body).toBe(200);
      const entries = RecordHistoryPageSchema.parse(response.json()).data;
      const create = entries.find((entry) => entry.action === 'projects.project.create');
      const update = entries.find((entry) => entry.action === 'projects.project.update');
      expect(create?.after).toMatchObject({ valueAmount: '1234.56', valueCurrency: 'PLN' });
      expect(update?.before).toMatchObject({ valueAmount: '1234.56', valueCurrency: 'PLN' });
      expect(update?.after).toMatchObject({ valueAmount: '987.65', valueCurrency: 'PLN' });
      // The store's values replace the names: no bookkeeping key reaches the reader.
      expect(response.body).not.toContain('changedFields');
      expect(response.body).not.toContain('valueChangeId');
    });

    it('the platform audit log holds no title — the history serves it from the Project’s own store (O-1)', async () => {
      const titled = await createProject(h, { title: 'S470-PRJ-TITLE', organizationIds: [orgA], visibility: 'everyone' });
      created.push(titled.id);
      const renamed = await callProjects(h, 'PATCH', `/${titled.id}`, {
        payload: { title: 'S470-PRJ-TITLE-NEW', version: titled.version },
      });
      expect(renamed.statusCode, renamed.body).toBe(200);
      const rows = (await h
        .em()
        .getConnection()
        .execute(`select "action", "state_before", "state_after" from "audit_log_entries" where "object_id" = ?`, [
          titled.id,
        ])) as Array<{ action: string; state_before: unknown; state_after: unknown }>;
      expect(JSON.stringify(rows)).not.toContain('S470');
      expect(rows.find((row) => row.action === 'projects.project.update')?.state_after).toMatchObject({
        changedFields: ['title'],
      });
      const response = await callProjects(h, 'GET', `/${titled.id}/history?limit=50`, { cookies: rep.cookies });
      expect(response.statusCode, response.body).toBe(200);
      const update = RecordHistoryPageSchema.parse(response.json()).data.find(
        (entry) => entry.action === 'projects.project.update',
      );
      expect(update).toMatchObject({ before: { title: 'S470-PRJ-TITLE' }, after: { title: 'S470-PRJ-TITLE-NEW' } });
    });

    it('keeps an amount as the Project stores it — two places — not as it was typed (T145)', async () => {
      const typed = await createProject(h, { title: 'Typed short', value: { amount: '1234.5', currency: 'PLN' } });
      created.push(typed.id);
      const edited = await callProjects(h, 'PATCH', `/${typed.id}`, {
        payload: { value: { amount: '987', currency: 'PLN' }, version: typed.version },
      });
      expect(edited.statusCode, edited.body).toBe(200);
      const entries = RecordHistoryPageSchema.parse(
        (await callProjects(h, 'GET', `/${typed.id}/history?limit=50`)).json(),
      ).data;
      const create = entries.find((entry) => entry.action === 'projects.project.create');
      const update = entries.find((entry) => entry.action === 'projects.project.update');
      expect(create?.after).toMatchObject({ valueAmount: '1234.50' });
      expect(update?.before).toMatchObject({ valueAmount: '1234.50' });
      expect(update?.after).toMatchObject({ valueAmount: '987.00' });
    });

    it('the values go with the Project', async () => {
      const doomed = await createProject(h, { title: 'Valued, then deleted', value: { amount: '5.00', currency: 'PLN' } });
      const count = async () =>
        (
          (await h
            .em()
            .getConnection()
            .execute(`select count(*)::int as "n" from "project_value_changes" where "project_id" = ?`, [
              doomed.id,
            ])) as Array<{ n: number }>
        )[0]!.n;
      expect(await count()).toBe(1);
      await deleteProjects(h, [doomed.id]);
      expect(await count()).toBe(0);
    });

    it('a reader is served no Organization out of their reach, in any entry', async () => {
      const response = await callProjects(h, 'GET', `/${audited.id}/history?limit=50`, { cookies: rep.cookies });
      expect(response.statusCode, response.body).toBe(200);
      const entries = RecordHistoryPageSchema.parse(response.json()).data;
      expect(response.body).not.toContain(orgB);
      const create = entries.find((entry) => entry.action === 'projects.project.create');
      expect(create?.after).toMatchObject({ organizationIds: [orgA] });
      const removal = entries.find((entry) => entry.action === 'projects.project.organization_remove');
      expect(removal?.before).toEqual({ organizationId: null });
      // An administrator reaching both is served both.
      const full = await callProjects(h, 'GET', `/${audited.id}/history?limit=50`);
      expect(full.body).toContain(orgB);
    });
  });

  describe('an override set, changed and ended (223 FR-022)', () => {
    const MANUAL = { valueAmount: '500.00', valueCurrency: 'EUR' };
    const OTHER = { valueAmount: '70.00', valueCurrency: 'PLN' };
    const CLEARED = { valueAmount: null, valueCurrency: null };

    beforeAll(async () => {
      await setAutomaticValues(h, true);
    });

    afterAll(async () => {
      await setAutomaticValues(h, false);
    });

    /** A project valued at 100.00 PLN by its order, with the manual value 500.00 EUR, automatic or overridden. */
    async function valued(overridden: boolean): Promise<ProjectDetail> {
      const made = await createProject(h, {
        title: 'Override history',
        organizationIds: [TEST_ORGANIZATION_ID],
        visibility: 'everyone',
        value: { amount: '500.00', currency: 'EUR' },
        ...(overridden ? { valueOverride: true } : {}),
      });
      created.push(made.id);
      return made;
    }

    it.each([
      { case: 'set with the amount stored', on: true, overridden: false, body: { valueOverride: true }, before: { valueOverridden: false, ...MANUAL }, after: { valueOverridden: true, ...MANUAL } },
      { case: 'changed while in effect', on: true, overridden: true, body: { value: { amount: '70.00', currency: 'PLN' } }, before: { valueOverridden: true, ...MANUAL }, after: { valueOverridden: true, ...OTHER } },
      { case: 'changed while not in effect', on: true, overridden: false, body: { value: { amount: '70.00', currency: 'PLN' } }, before: MANUAL, after: OTHER },
      { case: 'ended by choice', on: true, overridden: true, body: { valueOverride: false }, before: { valueOverridden: true, ...MANUAL }, after: { valueOverridden: false, ...MANUAL } },
      { case: 'ended by clearing the value', on: true, overridden: true, body: { value: null }, before: { valueOverridden: true, ...MANUAL }, after: { valueOverridden: false, ...CLEARED } },
      { case: 'ended by clearing the value while automatic values are off', on: false, overridden: true, body: { value: null }, before: { valueOverridden: true, ...MANUAL }, after: { valueOverridden: false, ...CLEARED } },
    ])('$case: one entry with the manual value before and after', async ({ on, overridden, body, before, after }) => {
      const project = await valued(overridden);
      if (!on) await setAutomaticValues(h, false);
      try {
        const response = await callProjects(h, 'PATCH', `/${project.id}`, { payload: { ...body, version: project.version } });
        expect(response.statusCode, response.body).toBe(200);
      } finally {
        if (!on) await setAutomaticValues(h, true);
      }
      const history = await callProjects(h, 'GET', `/${project.id}/history?limit=50`);
      expect(history.statusCode, history.body).toBe(200);
      const updates = RecordHistoryPageSchema.parse(history.json()).data.filter((entry) => entry.action === 'projects.project.update');
      expect(updates).toHaveLength(1);
      expect(updates[0]!.before).toMatchObject(before);
      expect(updates[0]!.after).toMatchObject(after);
      if (!('valueOverridden' in before)) {
        expect(updates[0]!.before).not.toHaveProperty('valueOverridden');
        expect(updates[0]!.after).not.toHaveProperty('valueOverridden');
      }
    });

    it('the history and the audit log hold the choice and never the computed amount', async () => {
      const project = await valued(false);
      const linked = await callProjects(h, 'POST', `/${project.id}/links`, { payload: { kind: 'order', recordId: (await seedCrmOrder(h.em())).id } });
      expect(linked.statusCode, linked.body).toBe(201);
      await sweepValues(h);
      let current = await getProject(h, project.id);
      expect(current.valueDetail?.computed.value).toEqual({ amount: '100.00', currency: 'PLN' });
      for (const valueOverride of [true, false]) {
        const response = await callProjects(h, 'PATCH', `/${project.id}`, { payload: { valueOverride, version: current.version } });
        expect(response.statusCode, response.body).toBe(200);
        current = await getProject(h, project.id);
      }
      const history = await callProjects(h, 'GET', `/${project.id}/history?limit=50`);
      expect(history.body).not.toContain('100.00');
      const rows = (await h
        .em()
        .getConnection()
        .execute(`select "state_before", "state_after" from "audit_log_entries" where "object_id" = ? and "action" = 'projects.project.update'`, [
          project.id,
        ])) as Array<{ state_before: Record<string, unknown>; state_after: Record<string, unknown> }>;
      expect(rows.map((row) => [row.state_before.valueOverridden, row.state_after.valueOverridden]).sort()).toEqual([
        [false, true],
        [true, false],
      ]);
      expect(JSON.stringify(rows)).not.toMatch(/100\.00|500\.00/);
    });
  });

  /**
   * `specs/223-project-value-and-parties/` FR-034 — a change of an Organization's
   * role is in the history with the role's name **as it was**, from the Project's
   * store; a rename afterwards does not rewrite it. For a reader who does not reach
   * the Organization, its id goes and the role stored beside it goes with it.
   */
  describe('Organization roles (223 FR-034)', () => {
    let orgA: string;
    let orgB: string;
    let rep: Person;
    let project: ProjectDetail;
    const roles: Record<'kept' | 'given' | 'hiddenFirst' | 'hiddenNext', { id: string; name: string }> = {} as never;

    async function role(key: keyof typeof roles, name: string): Promise<void> {
      const response = await callProjects(h, 'POST', '/organization-roles', { payload: { defaultName: name, name: { en: name } } });
      expect(response.statusCode, response.body).toBe(201);
      roles[key] = { id: (response.json().data as { id: string }).id, name };
    }

    async function history(who?: Person) {
      const response = await callProjects(h, 'GET', `/${project.id}/history?limit=50`, who ? { cookies: who.cookies } : {});
      expect(response.statusCode, response.body).toBe(200);
      return { body: response.body, entries: RecordHistoryPageSchema.parse(response.json()).data };
    }

    beforeAll(async () => {
      const tag = randomUUID().slice(0, 8);
      orgA = await seedCrmOrganization(h.em(), `Role history A ${tag}`);
      orgB = await seedCrmOrganization(h.em(), `Role history B ${tag}`);
      rep = await seedCrmSalesRep(h.em(), [orgA], ['projects:read']);
      await role('kept', `Surveyor ${tag}`);
      await role('given', `Fitter ${tag}`);
      await role('hiddenFirst', `Undisclosed first ${tag}`);
      await role('hiddenNext', `Undisclosed next ${tag}`);
      project = await createProject(h, {
        title: 'Role history',
        visibility: 'everyone',
        organizationIds: [orgA, orgB],
        roles: [
          { organizationId: orgA, roleId: roles.kept.id },
          { organizationId: orgB, roleId: roles.hiddenFirst.id },
        ],
      });
      created.push(project.id);
      const changed = await callProjects(h, 'PUT', `/${project.id}/organizations`, {
        payload: {
          organizationIds: [orgA, orgB],
          roles: [
            { organizationId: orgA, roleId: roles.given.id },
            { organizationId: orgB, roleId: roles.hiddenNext.id },
          ],
        },
      });
      expect(changed.statusCode, changed.body).toBe(200);
      // Renamed after the change: the history keeps the name of the time.
      const renamed = await callProjects(h, 'PATCH', `/organization-roles/${roles.kept.id}`, {
        payload: { defaultName: `Renamed ${tag}`, name: { en: `Renamed ${tag}` } },
      });
      expect(renamed.statusCode, renamed.body).toBe(200);
      // Organization B goes: the Project is now in the representative's reach.
      const narrowed = await callProjects(h, 'PUT', `/${project.id}/organizations`, { payload: { organizationIds: [orgA] } });
      expect(narrowed.statusCode, narrowed.body).toBe(200);
    });

    afterAll(async () => {
      rep?.undo();
      await deleteProjects(h, [project.id]);
      await h
        .em()
        .getConnection()
        .execute(`delete from "project_organization_roles" where "id" = any(?::uuid[])`, [`{${Object.values(roles).map((r) => r.id).join(',')}}`]);
    });

    const named = (name: string) => ({ name: { en: name }, defaultName: name });

    it('a change of role names the role as it was then, through a rename', async () => {
      const { entries } = await history();
      const change = entries.find(
        (entry) => entry.action === 'projects.project.organization_role_set' && (entry.after as { organizationId?: string }).organizationId === orgA,
      );
      expect(change?.before).toEqual({ organizationId: orgA, roleId: roles.kept.id, organizationRole: named(roles.kept.name) });
      expect(change?.after).toEqual({ organizationId: orgA, roleId: roles.given.id, organizationRole: named(roles.given.name) });
      const create = entries.find((entry) => entry.action === 'projects.project.create');
      expect((create?.after as { organizationRoles?: unknown }).organizationRoles).toEqual({
        [orgA]: named(roles.kept.name),
        [orgB]: named(roles.hiddenFirst.name),
      });
    });

    it('a reader out of an Organization’s reach is served neither its id nor the role it held, in a change or a create', async () => {
      const { body, entries } = await history(rep);
      for (const hidden of [orgB, roles.hiddenFirst.id, roles.hiddenFirst.name, roles.hiddenNext.id, roles.hiddenNext.name]) {
        expect(body).not.toContain(hidden);
      }
      const change = entries.find(
        (entry) => entry.action === 'projects.project.organization_role_set' && (entry.before as { organizationId?: string | null }).organizationId === null,
      );
      expect(change?.after).toEqual({ organizationId: null, roleId: null, organizationRole: null });
      const create = entries.find((entry) => entry.action === 'projects.project.create');
      expect((create?.after as { organizationRoles?: unknown }).organizationRoles).toEqual({ [orgA]: named(roles.kept.name) });
      // Positive control: an administrator reaching both is served both.
      const full = await history();
      expect(full.body).toContain(roles.hiddenNext.name);
      expect(full.body).toContain(orgB);
    });
  });
});
