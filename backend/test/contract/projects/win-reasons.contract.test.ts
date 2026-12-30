import { expect } from 'vitest';
import type { BackendServerHandle } from '../../helpers/test-server.js';
import { closeProject, createProject, moveProjectOk, stageNamed } from '../../integration/projects/helpers.js';
import { describeDictionaryContract } from './dictionary-contract.js';

/**
 * Win reasons — `specs/223-project-value-and-parties/contracts/admin-api.md`
 * §5, FR-036: the routes, answers and refusals of `/projects/loss-reasons`,
 * and no seeded row. A Project uses a reason by being completed for it; an
 * archived reason stays on that Project and is not offered to the next one
 * (422 `PROJECT_WIN_REASON_INVALID`).
 */
async function completeFor(h: BackendServerHandle, id: string) {
  const project = await createProject(h, { title: 'Won for a reason', visibility: 'everyone' });
  const built = await moveProjectOk(h, project.id, stageNamed(project, 'Build'), project.version);
  await moveProjectOk(h, project.id, stageNamed(project, 'Handover'), project.version + 1);
  void built;
  const response = await closeProject(h, project.id, { outcome: 'completed', winReasonIds: [id], version: project.version + 2 });
  return { response, projectId: project.id };
}

describeDictionaryContract({
  path: '/win-reasons',
  table: 'project_win_reasons',
  objectType: 'project_win_reason',
  actionPrefix: 'projects.win_reason',
  seeded: [],
  use: async (h, id) => {
    const { response, projectId } = await completeFor(h, id);
    expect(response.statusCode, response.body).toBe(200);
    return projectId;
  },
  shown: (project, id) => project.winReasons?.find((reason) => reason.id === id),
  useAnew: completeFor,
  archivedRefusal: 'PROJECT_WIN_REASON_INVALID',
});
