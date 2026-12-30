import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ProjectAnalyticsLossesResponseSchema,
  ProjectDetailResponseSchema,
  ProjectWinReasonResponseSchema,
  type ProjectDetail,
} from '@endora-commerce/contracts';
import { setupBackendServer, teardownBackendServer, type BackendServerHandle } from '../../helpers/test-server.js';
import { seedCrmAdmin, seedCrmOrganization } from '../../helpers/seed-crm.js';
import {
  callProjects,
  closeProject,
  createProject,
  deleteProjects,
  dictionaryIds,
  errorShape,
  getProject,
  moveProjectOk,
  reopenProject,
  stageNamed,
  warsawToday,
} from './helpers.js';

/**
 * `specs/223-project-value-and-parties/` FR-037 – FR-040, FR-048 — closing a
 * Project with several reasons (`POST /projects/:id/close`, contracts/admin-api.md
 * §5, research R-8), and FR-039 with the deployed version's reopen (T064).
 *
 * A lost close names one or more active loss reasons, by `lossReasonId`,
 * `lossReasonIds` or both (united); a completed close names win reasons, and
 * must once an active one exists. Every refusal leaves the Project open and
 * writes nothing. Reopening clears both sets — by a trigger, so also the
 * reopen of the version deployed before this one — and the trail keeps them.
 */
describe('projects — close reasons (223)', () => {
  let h: BackendServerHandle;
  let organizationId: string;
  let reasons: Record<string, string>;
  const projects: string[] = [];
  const winReasons: string[] = [];

  beforeAll(async () => {
    h = await setupBackendServer();
    organizationId = await seedCrmOrganization(h.em(), 'close-reasons');
    reasons = await dictionaryIds(h, 'project_loss_reasons');
  });

  afterAll(async () => {
    await deleteProjects(h, projects);
    if (winReasons.length > 0) {
      await h
        .em()
        .getConnection()
        .execute(`delete from "project_win_reasons" where "id" = any(?::uuid[])`, [`{${winReasons.join(',')}}`]);
    }
    await teardownBackendServer(h);
  });

  async function project(title = 'Closed for reasons'): Promise<ProjectDetail> {
    const made = await createProject(h, { title, visibility: 'everyone', organizationIds: [organizationId] });
    projects.push(made.id);
    return made;
  }

  /** A Project in its last Stage, from which it may be completed. */
  async function completable(): Promise<ProjectDetail> {
    const made = await project('To be completed');
    await moveProjectOk(h, made.id, stageNamed(made, 'Build'), made.version);
    await moveProjectOk(h, made.id, stageNamed(made, 'Handover'), made.version + 1);
    return getProject(h, made.id);
  }

  async function addWinReason(defaultName: string): Promise<string> {
    const response = await callProjects(h, 'POST', '/win-reasons', { payload: { defaultName, name: { en: defaultName } } });
    expect(response.statusCode, response.body).toBe(201);
    const id = ProjectWinReasonResponseSchema.parse(response.json()).data.id;
    winReasons.push(id);
    return id;
  }

  async function archiveWinReasons(): Promise<void> {
    for (const id of winReasons) await callProjects(h, 'POST', `/win-reasons/${id}/archive`);
  }

  /** What a refusal must leave as it was: the state, the version, the stored reasons, the trail. */
  async function state(projectId: string) {
    const connection = h.em().getConnection();
    const [row] = (await connection.execute(`select "state", "version", "loss_reason_id" from "projects" where "id" = ?`, [
      projectId,
    ])) as Array<Record<string, unknown>>;
    const loss = await connection.execute(`select "loss_reason_id" from "project_close_loss_reasons" where "project_id" = ?`, [projectId]);
    const win = await connection.execute(`select "win_reason_id" from "project_close_win_reasons" where "project_id" = ?`, [projectId]);
    const trail = (await h.auditLogService.query({ objectType: 'project', objectId: projectId })).length;
    return { row, loss, win, trail };
  }

  async function storedLossReasons(projectId: string): Promise<string[]> {
    const rows = (await h
      .em()
      .getConnection()
      .execute(`select "loss_reason_id" from "project_close_loss_reasons" where "project_id" = ? order by 1`, [projectId])) as Array<{
      loss_reason_id: string;
    }>;
    return rows.map((row) => row.loss_reason_id);
  }

  async function lossCounts(): Promise<Record<string, number>> {
    const today = warsawToday();
    const response = await callProjects(h, 'GET', `/analytics/losses?from=${today}&to=${today}&organizationId=${organizationId}`);
    expect(response.statusCode, response.body).toBe(200);
    const answer = ProjectAnalyticsLossesResponseSchema.parse(response.json());
    return Object.fromEntries(answer.data.byReason.map((row) => [row.code, row.count]));
  }

  const detailOf = (body: string): ProjectDetail => ProjectDetailResponseSchema.parse(JSON.parse(body)).data;

  /** Until a statement of this database waits on a lock — a row lock or an advisory one. */
  async function waitForLockWaiter(): Promise<void> {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const rows = (await h
        .em()
        .getConnection()
        .execute(`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' limit 1`)) as unknown[];
      if (rows.length > 0) return;
      if (Date.now() > deadline) throw new Error('no statement came to wait on the lock');
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  /**
   * A close queued behind a second connection: `hold` runs on that connection inside a
   * transaction, the close is sent and seen waiting, `meanwhile` runs, and the second
   * connection commits. Answers the close's response.
   */
  async function closeQueuedBehind(
    hold: (other: ReturnType<typeof h.em>) => Promise<void>,
    close: () => ReturnType<typeof closeProject>,
    meanwhile: () => Promise<void> = async () => {},
  ): ReturnType<typeof closeProject> {
    const other = h.em().fork();
    await other.begin();
    let settled = false;
    try {
      await hold(other);
      const closing = close();
      await waitForLockWaiter();
      await meanwhile();
      await other.commit();
      settled = true;
      return await closing;
    } finally {
      if (!settled) await other.rollback();
    }
  }

  const holdProject = (projectId: string) => async (other: ReturnType<typeof h.em>) => {
    await other.execute(`select 1 from "projects" where "id" = ? for update`, [projectId]);
  };

  it('lost for two reasons, named in capitals: both stored lowered, shown in list order, the first as the one reason', async () => {
    const made = await project();
    const response = await closeProject(h, made.id, {
      outcome: 'lost',
      lossReasonIds: [reasons['competitor']!.toUpperCase(), reasons['price']!],
      version: made.version,
    });
    expect(response.statusCode, response.body).toBe(200);
    const lost = detailOf(response.body);
    // *Price* is first in the list, so it is the first reason whatever the order sent.
    expect(lost.lossReasons?.map((reason) => reason.id)).toEqual([reasons['price'], reasons['competitor']]);
    expect(lost.lossReason?.id).toBe(reasons['price']);
    expect(await storedLossReasons(made.id)).toEqual([reasons['price'], reasons['competitor']].sort());
    const [row] = (await h.em().getConnection().execute(`select "loss_reason_id" from "projects" where "id" = ?`, [made.id])) as Array<{
      loss_reason_id: string;
    }>;
    expect(row!.loss_reason_id).toBe(reasons['price']);
    const [entry] = await h.auditLogService.query({ objectType: 'project', objectId: made.id, action: 'projects.project.close' });
    expect(entry?.stateAfter).toMatchObject({ lossReasonCode: 'price', lossReasonCodes: ['price', 'competitor'] });
  });

  it('the old single body closes as before; both keys given are united', async () => {
    const single = await project();
    const old = await closeProject(h, single.id, { outcome: 'lost', lossReasonId: reasons['other'], version: single.version });
    expect(old.statusCode, old.body).toBe(200);
    expect(detailOf(old.body).lossReasons?.map((reason) => reason.id)).toEqual([reasons['other']]);

    const both = await project();
    const united = await closeProject(h, both.id, {
      outcome: 'lost',
      lossReasonId: reasons['no_decision'],
      lossReasonIds: [reasons['price'], reasons['no_decision']],
      version: both.version,
    });
    expect(united.statusCode, united.body).toBe(200);
    expect(detailOf(united.body).lossReasons?.map((reason) => reason.id)).toEqual([reasons['price'], reasons['no_decision']]);
  });

  it('a lost close naming no reason is refused at lossReasonId, as before — 400, nothing written', async () => {
    const made = await project();
    const before = await state(made.id);
    for (const payload of [{ outcome: 'lost', version: made.version }, { outcome: 'lost', lossReasonIds: [], version: made.version }]) {
      const response = await closeProject(h, made.id, payload);
      expect(response.statusCode, response.body).toBe(400);
      expect(errorShape(response.body)).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    const missing = await closeProject(h, made.id, { outcome: 'lost', version: made.version });
    expect(JSON.stringify(errorShape(missing.body))).toContain('lossReasonId');
    expect(await state(made.id)).toEqual(before);
  });

  it('an archived loss reason among several is refused — 422, the Project stays open and nothing is written', async () => {
    const made = await project();
    const response = await callProjects(h, 'POST', '/loss-reasons', { payload: { defaultName: 'Retired reason', name: { en: 'Retired reason' } } });
    expect(response.statusCode, response.body).toBe(201);
    const retired = (response.json() as { data: { id: string } }).data.id;
    try {
      await callProjects(h, 'POST', `/loss-reasons/${retired}/archive`);
      const before = await state(made.id);
      const refused = await closeProject(h, made.id, {
        outcome: 'lost',
        lossReasonIds: [reasons['price'], retired],
        version: made.version,
      });
      expect(refused.statusCode, refused.body).toBe(422);
      expect(errorShape(refused.body)).toMatchObject({ code: 'PROJECT_LOSS_REASON_INVALID' });
      expect(await state(made.id)).toEqual(before);
    } finally {
      await h.em().getConnection().execute(`delete from "project_loss_reasons" where "id" = ?`, [retired]);
    }
  });

  it('a win reason is required only while one is active; an archived one is refused; a refusal leaves the Project open', async () => {
    // No active win reason: completing asks for none, as before (FR-038).
    const plain = await completable();
    const asBefore = await closeProject(h, plain.id, { outcome: 'completed', version: plain.version });
    expect(asBefore.statusCode, asBefore.body).toBe(200);
    expect(detailOf(asBefore.body).winReasons).toEqual([]);

    const price = await addWinReason('Best price');
    const speed = await addWinReason('Fast delivery');
    try {
      const made = await completable();
      const before = await state(made.id);
      const none = await closeProject(h, made.id, { outcome: 'completed', version: made.version });
      expect(none.statusCode, none.body).toBe(422);
      expect(errorShape(none.body)).toMatchObject({ code: 'PROJECT_WIN_REASON_REQUIRED' });
      expect(await state(made.id)).toEqual(before);

      await callProjects(h, 'POST', `/win-reasons/${speed}/archive`);
      const archived = await closeProject(h, made.id, { outcome: 'completed', winReasonIds: [price, speed], version: made.version });
      expect(archived.statusCode, archived.body).toBe(422);
      expect(errorShape(archived.body)).toMatchObject({ code: 'PROJECT_WIN_REASON_INVALID' });
      expect(await state(made.id)).toEqual(before);

      const won = await closeProject(h, made.id, { outcome: 'completed', winReasonIds: [price.toUpperCase()], version: made.version });
      expect(won.statusCode, won.body).toBe(200);
      expect(detailOf(won.body).winReasons).toEqual([{ id: price, name: 'Best price' }]);
      const [entry] = await h.auditLogService.query({ objectType: 'project', objectId: made.id, action: 'projects.project.close' });
      expect(entry?.stateAfter).toMatchObject({ state: 'completed', winReasonCodes: ['best_price'] });

      // The last active one archived: completing asks for none again.
      await archiveWinReasons();
      const after = await completable();
      const asked = await closeProject(h, after.id, { outcome: 'completed', version: after.version });
      expect(asked.statusCode, asked.body).toBe(200);
    } finally {
      await archiveWinReasons();
    }
  });

  it('the first win reason created while a completion waits for the Project is required — 422, nothing written (FR-038)', async () => {
    const made = await completable();
    const before = await state(made.id);
    try {
      const response = await closeQueuedBehind(
        holdProject(made.id),
        () => closeProject(h, made.id, { outcome: 'completed', version: made.version }),
        async () => void (await addWinReason('Arrived meanwhile')),
      );
      expect(response.statusCode, response.body).toBe(422);
      expect(errorShape(response.body)).toMatchObject({ code: 'PROJECT_WIN_REASON_REQUIRED' });
      expect(await state(made.id)).toEqual(before);
    } finally {
      await archiveWinReasons();
    }
  });

  it('a win reason restored while a completion waits for the Project is required — 422, nothing written', async () => {
    const restored = await addWinReason('Restored meanwhile');
    await archiveWinReasons();
    const made = await completable();
    const before = await state(made.id);
    try {
      const response = await closeQueuedBehind(
        holdProject(made.id),
        () => closeProject(h, made.id, { outcome: 'completed', version: made.version }),
        async () => {
          const answer = await callProjects(h, 'POST', `/win-reasons/${restored}/restore`);
          expect(answer.statusCode, answer.body).toBe(200);
        },
      );
      expect(response.statusCode, response.body).toBe(422);
      expect(errorShape(response.body)).toMatchObject({ code: 'PROJECT_WIN_REASON_REQUIRED' });
      expect(await state(made.id)).toEqual(before);
    } finally {
      await archiveWinReasons();
    }
  });

  it('a completion naming none waits for a write of the win reasons holding the list, and then sees its row — 422', async () => {
    const restored = await addWinReason('Restored under the list lock');
    await archiveWinReasons();
    const made = await completable();
    const before = await state(made.id);
    try {
      // A restore as the dictionary writes it, played by hand: the list's lock first, then the row.
      const response = await closeQueuedBehind(
        async (other) => {
          await other.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', ['projects.dictionary:project_win_reasons']);
          await other.execute(`update "project_win_reasons" set "archived_at" = null where "id" = ?`, [restored]);
        },
        () => closeProject(h, made.id, { outcome: 'completed', version: made.version }),
      );
      expect(response.statusCode, response.body).toBe(422);
      expect(errorShape(response.body)).toMatchObject({ code: 'PROJECT_WIN_REASON_REQUIRED' });
      expect(await state(made.id)).toEqual(before);
    } finally {
      await archiveWinReasons();
    }
  });

  it('a restore of a win reason waits for the completion holding the list', async () => {
    const restored = await addWinReason('Restore that waits');
    await archiveWinReasons();
    const other = h.em().fork();
    await other.begin();
    let settled = false;
    try {
      // What a completion holds inside its transaction, held by hand.
      await other.execute('select pg_advisory_xact_lock_shared(hashtextextended(?, 0))', ['projects.dictionary:project_win_reasons']);
      const restoring = callProjects(h, 'POST', `/win-reasons/${restored}/restore`);
      await waitForLockWaiter();
      await other.commit();
      settled = true;
      const answer = await restoring;
      expect(answer.statusCode, answer.body).toBe(200);
    } finally {
      if (!settled) await other.rollback();
      await archiveWinReasons();
    }
  });

  it('a loss reason archived by a plain update between the first check and the write is refused — 422, nothing written', async () => {
    const made = await project();
    const before = await state(made.id);
    const added = await callProjects(h, 'POST', '/loss-reasons', { payload: { defaultName: 'Archived meanwhile', name: { en: 'Archived meanwhile' } } });
    expect(added.statusCode, added.body).toBe(201);
    const retired = (added.json() as { data: { id: string } }).data.id;
    try {
      const response = await closeQueuedBehind(
        holdProject(made.id),
        () => closeProject(h, made.id, { outcome: 'lost', lossReasonIds: [reasons['price']!, retired], version: made.version }),
        async () => {
          await h.em().getConnection().execute(`update "project_loss_reasons" set "archived_at" = now() where "id" = ?`, [retired]);
        },
      );
      expect(response.statusCode, response.body).toBe(422);
      expect(errorShape(response.body)).toMatchObject({ code: 'PROJECT_LOSS_REASON_INVALID' });
      expect(await state(made.id)).toEqual(before);
    } finally {
      await h.em().getConnection().execute(`delete from "project_loss_reasons" where "id" = ?`, [retired]);
    }
  });

  it('a plain update archiving a reason waits for a close that has read it under its lock, until the close commits', async () => {
    const made = await project();
    const added = await callProjects(h, 'POST', '/loss-reasons', { payload: { defaultName: 'Archived after the read', name: { en: 'Archived after the read' } } });
    expect(added.statusCode, added.body).toBe(201);
    const retired = (added.json() as { data: { id: string } }).data.id;
    const connection = h.em().getConnection();
    // Whether the plain update of `archived_at` is waiting on a lock now.
    const archiveWaiting = async (): Promise<boolean> =>
      ((await connection.execute(
        `select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'
            and query like 'update "project_loss_reasons" set "archived_at"%' limit 1`,
      )) as unknown[]).length > 0;
    let archived = false;
    let archiving: Promise<void> | undefined;
    try {
      const response = await closeQueuedBehind(
        // The close's next write after reading the reasons under its lock: held here, so
        // the close stops with the reason rows read and its transaction open.
        async (other) => {
          await other.execute(`lock table "project_close_loss_reasons" in share mode`);
        },
        () => closeProject(h, made.id, { outcome: 'lost', lossReasonIds: [retired], version: made.version }),
        async () => {
          archiving = connection
            .execute(`update "project_loss_reasons" set "archived_at" = now() where "id" = ?`, [retired])
            .then(() => {
              archived = true;
            });
          const deadline = Date.now() + 10_000;
          while (!(await archiveWaiting())) {
            // With `for key share` the update does not conflict with the close's read and lands at once.
            expect(archived, 'the archive landed while the close held the reason').toBe(false);
            if (Date.now() > deadline) throw new Error('the archive neither waited nor landed');
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          expect(archived).toBe(false);
        },
      );
      expect(response.statusCode, response.body).toBe(200);
      await archiving;
      expect(archived).toBe(true);
      expect(await storedLossReasons(made.id)).toEqual([retired]);
    } finally {
      await archiving?.catch(() => {});
      // The Project names the reason now: it goes first, then the reason.
      await deleteProjects(h, [made.id]);
      await connection.execute(`delete from "project_loss_reasons" where "id" = ?`, [retired]);
    }
  });

  it('a caller without projects:write is refused 403 and nothing is written (FR-048)', async () => {
    const made = await project();
    const reader = await seedCrmAdmin(h.em(), 'close-reasons-reader', ['projects:read']);
    try {
      const before = await state(made.id);
      const response = await closeProject(
        h,
        made.id,
        { outcome: 'lost', lossReasonIds: [reasons['price']], version: made.version },
        reader.cookies,
      );
      expect(response.statusCode, response.body).toBe(403);
      expect(await state(made.id)).toEqual(before);
    } finally {
      reader.undo();
    }
  });

  it('reopening clears both sets; the trail keeps the reasons it was closed for (FR-039)', async () => {
    const made = await project();
    const lost = await closeProject(h, made.id, {
      outcome: 'lost',
      lossReasonIds: [reasons['price'], reasons['competitor']],
      version: made.version,
    });
    expect(lost.statusCode, lost.body).toBe(200);
    const reopened = await reopenProject(h, made.id, detailOf(lost.body).version);
    expect(reopened.statusCode, reopened.body).toBe(200);
    const open = detailOf(reopened.body);
    expect(open).toMatchObject({ state: 'open', lossReason: null, lossReasons: [], winReasons: [] });
    expect(await storedLossReasons(made.id)).toEqual([]);
    const [entry] = await h.auditLogService.query({ objectType: 'project', objectId: made.id, action: 'projects.project.close' });
    expect(entry?.stateAfter).toMatchObject({ lossReasonCodes: ['price', 'competitor'] });
  });

  it('the deployed version’s reopen, which clears only loss_reason_id: the next close shows, counts and stores its own reason only', async () => {
    const made = await project('Reopened by the previous version');
    const lost = await closeProject(h, made.id, {
      outcome: 'lost',
      lossReasonIds: [reasons['price'], reasons['competitor']],
      version: made.version,
    });
    expect(lost.statusCode, lost.body).toBe(200);
    const closedIn = stageNamed(made, 'Design');
    // The statement the version deployed before this one runs to reopen (`move-service.ts`).
    await h
      .em()
      .getConnection()
      .execute(
        `update "projects" set "state" = 'open', "closed_at" = null, "current_stage_id" = ?, "lost_stage_id" = null,
                "loss_reason_id" = null, "loss_comment" = null, "version" = "version" + 1 where "id" = ?`,
        [closedIn, made.id],
      );
    const before = await lossCounts();
    const reopened = await getProject(h, made.id);
    const again = await closeProject(h, made.id, { outcome: 'lost', lossReasonId: reasons['other'], version: reopened.version });
    expect(again.statusCode, again.body).toBe(200);
    expect(detailOf(again.body).lossReasons?.map((reason) => reason.id)).toEqual([reasons['other']]);
    expect(await storedLossReasons(made.id)).toEqual([reasons['other']]);
    const after = await lossCounts();
    expect((after['other'] ?? 0) - (before['other'] ?? 0)).toBe(1);
    expect(after['price'] ?? 0).toBe(before['price'] ?? 0);
    expect(after['competitor'] ?? 0).toBe(before['competitor'] ?? 0);
  });

  it('the same for a won Project: reopened by the previous version, its win reasons do not come back', async () => {
    const price = await addWinReason('Good fit');
    try {
      const made = await completable();
      const won = await closeProject(h, made.id, { outcome: 'completed', winReasonIds: [price], version: made.version });
      expect(won.statusCode, won.body).toBe(200);
      await h
        .em()
        .getConnection()
        .execute(
          `update "projects" set "state" = 'open', "closed_at" = null, "version" = "version" + 1 where "id" = ?`,
          [made.id],
        );
      expect(await h.em().getConnection().execute(`select 1 from "project_close_win_reasons" where "project_id" = ?`, [made.id])).toEqual([]);
      const lost = await closeProject(h, made.id, { outcome: 'lost', lossReasonId: reasons['price'], version: (await getProject(h, made.id)).version });
      expect(lost.statusCode, lost.body).toBe(200);
      expect(detailOf(lost.body)).toMatchObject({ state: 'lost', winReasons: [] });
    } finally {
      await archiveWinReasons();
    }
  });

  it('a lost row written by raw SQL, with no join rows, still shows and counts its reason (FR-041)', async () => {
    const made = await project('Written by hand');
    const before = await lossCounts();
    await h
      .em()
      .getConnection()
      .execute(
        `update "projects" set "state" = 'lost', "closed_at" = now(), "lost_stage_id" = "current_stage_id",
                "loss_reason_id" = ? where "id" = ?`,
        [reasons['no_decision'], made.id],
      );
    const shown = await getProject(h, made.id);
    expect(shown.lossReasons?.map((reason) => reason.id)).toEqual([reasons['no_decision']]);
    expect(shown.lossReason?.id).toBe(reasons['no_decision']);
    const after = await lossCounts();
    expect((after['no_decision'] ?? 0) - (before['no_decision'] ?? 0)).toBe(1);
  });
});
