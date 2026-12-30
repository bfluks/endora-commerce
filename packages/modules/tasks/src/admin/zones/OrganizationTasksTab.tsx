import type { ReactNode } from 'react';
import type { AdminZoneProps } from '@endora-commerce/contracts';
import { TasksPanel } from './TasksPanel.js';

/**
 * `tasks`' contribution to `organization.detail.tabs`: the Tasks linked to the
 * Organization itself — not those of its branches, orders, quote requests or
 * opportunities — as a tab of the record (`specs/226-department-tasks/` FR-004,
 * FR-006; `contracts/admin-ui.md` §1). The tab names the panel, so the panel
 * repeats no heading. It writes nothing, so it joins no Save of the host.
 */
export function OrganizationTasksTab({ organizationId }: AdminZoneProps<'organization.detail.tabs'>): ReactNode {
  return <TasksPanel kind="organization" recordId={organizationId} layout="tab" />;
}

/** The default export the zone declaration's dynamic-import factory resolves. */
export default OrganizationTasksTab;
