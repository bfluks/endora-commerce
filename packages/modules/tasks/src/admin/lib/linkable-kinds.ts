import { useCallback } from 'react';
import { TASK_LINK_KINDS, type TaskLinkKind, type TaskLookupOption, type TaskRecordLookupPurpose } from '@endora-commerce/contracts';
import { useAuth, useModulePresence } from '@endora-commerce/admin-kit/lib';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';

/**
 * The module that owns each kind a Task may be linked to, and the codes it asks for, by purpose:
 * `link` — linking one of its records; `filter` — reading one, to filter the list by it. The same
 * code but for a Quote Request: linking one stays on `rfqs:handle`, reading one also accepts
 * `rfqs:read` (issue #3238). Any one code of a list is enough. An Organization is linked and read
 * with the codes its own screen opens with (`specs/226-department-tasks/` FR-002); the server
 * decides its reach.
 */
const OWNER: Readonly<
  Record<TaskLinkKind, { module: string; permissions: Readonly<Record<TaskRecordLookupPurpose, readonly string[]>> }>
> = {
  opportunity: { module: 'crm', permissions: { link: ['crm:read'], filter: ['crm:read'] } },
  order: { module: 'orders', permissions: { link: ['orders:read'], filter: ['orders:read'] } },
  quote_request: {
    module: 'quote_requests',
    permissions: { link: ['rfqs:handle'], filter: ['rfqs:read', 'rfqs:handle'] },
  },
  organization: {
    module: 'organizations',
    permissions: { link: ['customers:read', 'customers:manage'], filter: ['customers:read', 'customers:manage'] },
  },
};

function useKinds(purpose: TaskRecordLookupPurpose): TaskLinkKind[] {
  const { isPresent } = useModulePresence();
  const { hasPermission } = useAuth();
  return TASK_LINK_KINDS.filter(
    (kind) => isPresent(OWNER[kind].module) && OWNER[kind].permissions[purpose].some((code) => hasPermission(code)),
  );
}

/** The kinds of record this writer may link a Task to: their module is on, and the writer holds the code linking asks. */
export function useLinkableKinds(): TaskLinkKind[] {
  return useKinds('link');
}

/** The kinds of linked record this reader may filter the list by: their module is on, and the reader may read them. */
export function useFilterableKinds(): TaskLinkKind[] {
  return useKinds('filter');
}

/**
 * The options of a record lookup as a picker shows them: a private customer's personal
 * Organization says so in words on its second line (`specs/226-department-tasks/` FR-060), so it
 * is not taken for a company.
 */
export function useMarkedRecordOptions(): (options: readonly TaskLookupOption[]) => TaskLookupOption[] {
  const t = useTranslation('tasks');
  return useCallback(
    (options) => options.map((option) => (option.personal ? { ...option, sublabel: t('links.personal') } : option)),
    [t],
  );
}
