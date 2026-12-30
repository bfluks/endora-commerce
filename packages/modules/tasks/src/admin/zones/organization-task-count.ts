import type { RecordTabCounter } from '@endora-commerce/admin-kit/contributions';
import { tasksApi } from '../api.js';

/**
 * The count on the Organization's *Tasks* tab (`specs/226-department-tasks/`
 * FR-004): the **open** Tasks linked directly to the Organization that the
 * reader may see. One `GET /tasks/count`, which applies the list's filters and
 * its visibility pre-filter, so the badge and the tab's list cannot disagree.
 * Its own chunk: the kit imports it only for a reader who can see the tab.
 */
const countOpenOrganizationTasks: RecordTabCounter<'organization.detail.tabs'> = ({ organizationId }, signal) =>
  tasksApi.countTasksBy(
    new URLSearchParams({ linkedKind: 'organization', linkedId: organizationId, statusCategory: 'open' }),
    signal,
  );

/** The default export the contribution's count factory resolves. */
export default countOpenOrganizationTasks;
