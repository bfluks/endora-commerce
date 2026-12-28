import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProjectDetail, ProjectReadPort, ProjectRecord, QuoteRequestReadPort } from '@endora-commerce/contracts';
import { enterSystemScope, ModuleDisabledError } from '@endora-commerce/platform/kernel';
import { withSystemScopeActingFor } from '@endora-commerce/platform/tenancy';
import { TEST_ORGANIZATION_ID } from '../../helpers/test-actors.js';
import { resolveTenantContext } from '@endora-commerce/platform/composition';
import { runWithTenantContext } from '../../../src/tenancy/tenant-context.js';
import {
  setupBackendServer,
  teardownBackendServer,
  type BackendServerHandle,
} from '../../helpers/test-server.js';
import { withModuleOff } from '../../helpers/off-state.js';
import { seedCrmAdmin, seedCrmOrder, seedCrmOrganization, setCrmSetting, submitCrmQuoteRequest } from '../../helpers/seed-crm.js';
import {
  callProjects,
  createProject,
  deleteProjects,
  setAutomaticValues,
  setProjectsVisibility,
  stageNamed,
  sweepValues,
} from '../../integration/projects/helpers.js';

/**
 * `projectReadPort` — reading Projects from another module, an overlay or a
 * later feature (`specs/163-projects-and-tasks/contracts/ports-and-events.md`
 * §2; T132's Phase 8 note).
 *
 * Plain records, never an entity, under the **caller's** context: a Project out
 * of the caller's Organization reach or visibility is `null`, exactly as one
 * that does not exist. Gated: resolving it while `projects` is off throws
 * `ModuleDisabledError`.
 */
describe('projects (contract) — projectReadPort', () => {
  let h: BackendServerHandle;
  type Person = { cookies: { b2b_session: string }; adminUserId: string; undo: () => void };
  let member: Person;
  let other: Person;
  let organizationA = '';
  let organizationB = '';
  let open: ProjectDetail;
  let hidden: ProjectDetail;
  let order = '';
  let unlinkedOrder = '';
  let linkId = '';
  const created: string[] = [];

  const port = () => h.container.resolve<ProjectReadPort>('projectReadPort');
  /** Call the port as `adminUserId`, reaching every Organization or only `organizationIds`. */
  const as = <T>(adminUserId: string, body: () => Promise<T>, organizationIds?: string[]): Promise<T> =>
    runWithTenantContext(
      resolveTenantContext(
        { kind: 'admin', adminUserId },
        organizationIds === undefined
          ? { allowAll: true, allowedOrganizationIds: [] }
          : { allowAll: false, allowedOrganizationIds: organizationIds },
      ),
      body,
    );

  beforeAll(async () => {
    h = await setupBackendServer();
    member = await seedCrmAdmin(h.em(), 'port-member', ['projects:read']);
    other = await seedCrmAdmin(h.em(), 'port-other', ['projects:read']);
    await setProjectsVisibility(h, 'members');
    organizationA = await seedCrmOrganization(h.em(), 'Read port A');
    organizationB = await seedCrmOrganization(h.em(), 'Read port B');
    open = await createProject(h, {
      title: 'Read port open',
      visibility: 'everyone',
      organizationIds: [organizationA],
      value: { amount: '1200.50', currency: 'PLN' },
    });
    hidden = await createProject(h, {
      title: 'Read port hidden',
      visibility: 'members_and_listed',
      organizationIds: [organizationA],
      members: [{ adminUserId: member.adminUserId, roleIds: [] }],
    });
    created.push(open.id, hidden.id);
    order = (await seedCrmOrder(h.em(), { organizationId: organizationA })).id;
    unlinkedOrder = (await seedCrmOrder(h.em(), { organizationId: organizationA })).id;
    const link = await callProjects(h, 'POST', `/${hidden.id}/links`, { payload: { kind: 'order', recordId: order } });
    expect(link.statusCode, link.body).toBe(201);
    linkId = (JSON.parse(link.body) as { data: { id: string } }).data.id;
  });

  afterAll(async () => {
    for (const person of [member, other]) person?.undo();
    await deleteProjects(h, created);
    await teardownBackendServer(h);
  });

  it('finds a Project by id as a plain record, and no entity', async () => {
    const record = await as(other.adminUserId, () => port().findById(open.id));
    expect(record).toEqual({
      id: open.id,
      number: open.number,
      title: 'Read port open',
      state: 'open',
      currentStageId: stageNamed(open, 'Design'),
      currentStageName: 'Design',
      organizationIds: [organizationA],
      valueAmount: '1200.50',
      valueCurrency: 'PLN',
      templateId: null,
      closedAt: null,
      createdAt: expect.any(Date),
      // `specs/192-organization-merge/` FR-051 — set on an archived (merged) Project only.
      mergedIntoProjectId: null,
      mergedAt: null,
      mergeId: null,
      // `specs/186-aggregate-ports/` FR-015 and R-22.3.
      customFieldValues: {},
      version: open.version,
      configurationVersion: open.configurationVersion,
    });
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
  });

  it('answers null for an invisible Project exactly as for a missing id or a non-id', async () => {
    expect((await as(member.adminUserId, () => port().findById(hidden.id)))?.id).toBe(hidden.id);
    expect(await as(other.adminUserId, () => port().findById(hidden.id))).toBeNull();
    expect(await as(other.adminUserId, () => port().findById('00000000-0000-4000-8000-00000000dead'))).toBeNull();
    expect(await as(other.adminUserId, () => port().findById('not-an-id'))).toBeNull();
    // Out of reach: an administrator confined to another Organization.
    expect(await as(other.adminUserId, () => port().findById(open.id), [organizationB])).toBeNull();
    expect((await as(other.adminUserId, () => port().findById(open.id), [organizationA]))?.id).toBe(open.id);
  });

  it('finds the Project a record is linked to, only for a reader who may see it', async () => {
    expect((await as(member.adminUserId, () => port().findByRecord('order', order)))?.id).toBe(hidden.id);
    expect(await as(other.adminUserId, () => port().findByRecord('order', order))).toBeNull();
    expect(await as(member.adminUserId, () => port().findByRecord('order', unlinkedOrder))).toBeNull();
    // The same id under another kind is another record.
    expect(await as(member.adminUserId, () => port().findByRecord('quote_request', order))).toBeNull();
    expect(await as(member.adminUserId, () => port().findByRecord('order', 'not-an-id'))).toBeNull();
  });

  // `specs/209-quote-led-crm/` research R-08 — the link a record is held by, so a module that
  // linked it (CRM following a quote's Project) can unlink it again through the command port.
  it('finds the link holding a record, only for a reader who may see its Project', async () => {
    expect(await as(member.adminUserId, () => port().findLinkByRecord('order', order))).toEqual({
      projectId: hidden.id,
      linkId,
    });
    // Hidden: the Project is out of the reader's visibility.
    expect(await as(other.adminUserId, () => port().findLinkByRecord('order', order))).toBeNull();
    // None: a record in no Project, the same id under another kind, a non-id.
    expect(await as(member.adminUserId, () => port().findLinkByRecord('order', unlinkedOrder))).toBeNull();
    expect(await as(member.adminUserId, () => port().findLinkByRecord('quote_request', order))).toBeNull();
    expect(await as(member.adminUserId, () => port().findLinkByRecord('order', 'not-an-id'))).toBeNull();
  });

  it('fails closed while projects is off', async () => {
    await withModuleOff('projects', 'deactivated', async () => {
      await expect(as(member.adminUserId, async () => port().findById(open.id))).rejects.toBeInstanceOf(ModuleDisabledError);
    });
    expect((await as(member.adminUserId, () => port().findById(open.id)))?.id).toBe(open.id);
  });

  /**
   * `specs/223-project-value-and-parties/` FR-010, FR-014, SC-003 — while automatic values are on,
   * `valueAmount` is the value in effect for the caller: the system passes every check, an
   * administrator a system scope acts for is answered as that administrator.
   */
  describe('the value in effect for the caller (223)', () => {
    let project: ProjectDetail;
    let quoteId = '';
    let permitted: Person;
    let restricted: Person;
    const FROM_QUOTE = { valueAmount: '84.00', valueCurrency: 'PLN', valueBasis: { origin: 'computed', source: 'quote', agreement: 'none', unavailable: false } };
    const UNAVAILABLE = { valueAmount: null, valueCurrency: null, valueBasis: { origin: 'computed', source: null, agreement: null, unavailable: true } };
    const valueInEffectOf = (record: ProjectRecord | null) => ({ valueAmount: record?.valueAmount, valueCurrency: record?.valueCurrency, valueBasis: record?.valueBasis });

    beforeAll(async () => {
      await setAutomaticValues(h, true);
      permitted = await seedCrmAdmin(h.em(), 'port-permitted', ['projects:read', 'rfqs:read']);
      restricted = await seedCrmAdmin(h.em(), 'port-restricted', ['projects:read']);
      project = await createProject(h, { title: 'Read port valued by a quote', visibility: 'everyone', organizationIds: [TEST_ORGANIZATION_ID] });
      created.push(project.id);
      quoteId = (await submitCrmQuoteRequest(h)).id;
      const linked = await callProjects(h, 'POST', `/${project.id}/links`, { payload: { kind: 'quote_request', recordId: quoteId } });
      expect(linked.statusCode, linked.body).toBe(201);
      await sweepValues(h);
    });

    afterAll(async () => {
      await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
      await setAutomaticValues(h, false);
      for (const person of [permitted, restricted]) person?.undo();
    });

    it.each([
      { case: 'an administrator who may read quotes', call: () => as(permitted.adminUserId, () => port().findById(project.id)), expected: () => FROM_QUOTE },
      { case: 'an administrator who may not', call: () => as(restricted.adminUserId, () => port().findById(project.id)), expected: () => UNAVAILABLE },
      { case: 'the system', call: () => enterSystemScope('223: a system caller of the port', () => port().findById(project.id)), expected: () => FROM_QUOTE },
    ])('answers $case', async ({ call, expected }) => {
      expect(valueInEffectOf(await call())).toEqual(expected());
    });

    it('checks the quotes of many Projects in one question to Quote Requests, and answers each its value', async () => {
      const five: string[] = [];
      for (let index = 0; index < 5; index += 1) {
        const made = await createProject(h, { title: `Read port batch ${index}`, visibility: 'everyone', organizationIds: [TEST_ORGANIZATION_ID] });
        created.push(made.id);
        const linked = await callProjects(h, 'POST', `/${made.id}/links`, {
          payload: { kind: 'quote_request', recordId: (await submitCrmQuoteRequest(h)).id },
        });
        expect(linked.statusCode, linked.body).toBe(201);
        five.push(made.id);
      }
      await sweepValues(h);
      const asked = vi.spyOn(h.container.resolve<QuoteRequestReadPort>('quoteRequestReadPort'), 'findByIds');
      try {
        // Of limited reach, so every quote a stored figure comes from is asked about.
        const records = await as(permitted.adminUserId, () => port().findByIds(five), [TEST_ORGANIZATION_ID]);
        expect(records.map(valueInEffectOf)).toEqual(five.map(() => FROM_QUOTE));
        expect(asked).toHaveBeenCalledTimes(1);
      } finally {
        asked.mockRestore();
      }
    });

    it('answers a system scope acting for an administrator from whom the quote is hidden as that administrator: no amount', async () => {
      await setCrmSetting(h, 'quote_requests.visibility', 'own');
      try {
        const record = await withSystemScopeActingFor(permitted.adminUserId, '223: acting for an administrator', () => port().findById(project.id));
        expect(valueInEffectOf(record)).toEqual(UNAVAILABLE);
      } finally {
        await setCrmSetting(h, 'quote_requests.visibility', 'everyone');
      }
    });
  });
});
