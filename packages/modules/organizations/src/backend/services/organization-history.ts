import type { EntityManager } from '@mikro-orm/postgresql';
import {
  ADMIN_PERMISSION_WILDCARD,
  type AdminUserReadPort,
  type PermissionReadPort,
  type RecordHistoryPage,
  type RecordHistoryQuery,
} from '@endora-commerce/contracts';
import {
  readRecordHistory,
  recordedNamesOnly,
  withoutCustomFields,
  type AuditPort,
  type RecordHistoryStates,
  type RecordValueChange,
} from '@endora-commerce/platform/kernel';
import { withSystemScope } from '@endora-commerce/platform/tenancy';
import { OrganizationValueChange } from '../entities/organization-value-change.entity.js';
import { ORGANIZATION_VALUE_FIELDS } from './organization-value-store.js';

/** The permission `custom_fields` gates its definitions and values with. */
const CUSTOM_FIELDS_READ_PERMISSION = 'custom_fields:read';

/**
 * `specs/228-bulk-owner-reassignment/` (FR-029, R-12) — the sales representative actions whose
 * people the history names. Their entries hold administrator ids only; {@link salesRepState} reads
 * them into the two keys below, which no other entry carries, and the names are resolved per reader.
 */
const SALES_REP_ACTIONS: ReadonlySet<string> = new Set([
  'organization.sales_rep_assign',
  'organization.sales_rep_unassign',
  'organization.sales_rep_replace',
]);
const SALES_REP_IDS = 'salesRepAdminUserIds';
const SALES_REP_OPERATION = 'salesRepOperationId';

/** The codes and names of an entry's own state the history serves. */
const SERVED_KEYS: ReadonlySet<string> = new Set([
  'status',
  'isPersonal',
  'creditInheritanceMode',
  'changedFields',
  'changedCustomFields',
  SALES_REP_IDS,
  SALES_REP_OPERATION,
]);

const asObject = (state: unknown): Record<string, unknown> | null =>
  state !== null && typeof state === 'object' && !Array.isArray(state) ? (state as Record<string, unknown>) : null;
const ids = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []);

/**
 * One state of an audited entry as the history reads it. A sales representative action keeps the
 * people it names (`adminUserId` of an assignment or a removal, `adminUserIds` of a replacement) and
 * a replacement's operation id, and nothing else; every other entry loses the two keys if it
 * happened to carry them.
 */
export function salesRepState(action: string, state: unknown): unknown {
  const record = asObject(state);
  if (record === null) return state;
  if (!SALES_REP_ACTIONS.has(action)) {
    const { [SALES_REP_IDS]: _ids, [SALES_REP_OPERATION]: _operation, ...rest } = record;
    return rest;
  }
  const people = typeof record['adminUserId'] === 'string' ? [record['adminUserId']] : ids(record['adminUserIds']);
  const operationId = typeof record['operationId'] === 'string' ? record['operationId'] : null;
  return { [SALES_REP_IDS]: people, ...(operationId === null ? {} : { [SALES_REP_OPERATION]: operationId }) };
}

/** The fields whose values an entry may hold and the history only names. */
const NAMED_FIELDS = [
  ...ORGANIZATION_VALUE_FIELDS,
  'legalName',
  'registeredAddress',
  'customerGroupId',
  'orderConfirmationEmails',
] as const;

/**
 * What the history serves of an entry itself: that it happened, a few codes, and
 * the **names** of what changed — never a value, whatever the entry holds.
 *
 * An `organization` entry is written by many Commands, other modules' among
 * them, and holds ids, counts and codes meant for the audit log, behind
 * `audit_log:read`; a reader of the history holds only the page's own
 * permission. And an entry from before names-only recording (#470) holds the
 * whole Organization: on one that was a private person's and is now a company,
 * that is the person's name, e-mail addresses and custom fields. So both sides
 * are compared here and only the names of what differs go on; values come from
 * this module's store alone, whose rows a conversion deletes.
 */
export const recordedNames = recordedNamesOnly({ servedKeys: SERVED_KEYS, namedFields: NAMED_FIELDS });

/**
 * Whether an administrator may read custom fields. A function rather than a
 * literal at the composition site: `check:port-catches` follows the port
 * through the value.
 */
export function createCustomFieldsReadCheck(
  permissions: Pick<PermissionReadPort, 'listPermissions'>,
): (adminUserId: string) => Promise<boolean> {
  return async (adminUserId) => {
    const held = await permissions.listPermissions(adminUserId);
    return held.includes(ADMIN_PERMISSION_WILDCARD) || held.includes(CUSTOM_FIELDS_READ_PERMISSION);
  };
}

export interface OrganizationHistoryDeps {
  readonly auditLog: Pick<AuditPort, 'query'>;
  readonly adminUsers: Pick<AdminUserReadPort, 'findByIds'>;
  readonly mayReadCustomFields: () => Promise<boolean>;
}

/**
 * One page of an Organization's history, newest first (issue #1031): every
 * Command recorded against `organization` and its id, with the values this
 * module's store kept for it. An entry without a row serves
 * the names of what it changed ({@link recordedNames}).
 *
 * **For a route that has proved the Organization is in the reader's reach** —
 * the audit log is no Organization's row and nothing filters a read of it. The
 * store is read by the same id, so a pointer to another Organization's row
 * reads nothing.
 */
export async function readOrganizationHistory(
  em: EntityManager,
  deps: OrganizationHistoryDeps,
  organizationId: string,
  query: RecordHistoryQuery,
): Promise<RecordHistoryPage> {
  const auditLog: Pick<AuditPort, 'query'> = {
    query: async (query) =>
      // A copy of each entry, never the entry: it may be a managed row of the audit log.
      (await deps.auditLog.query(query)).map(
        (entry) =>
          ({
            ...entry,
            stateBefore: salesRepState(entry.action, entry.stateBefore ?? null),
            stateAfter: salesRepState(entry.action, entry.stateAfter ?? null),
          }) as unknown as typeof entry,
      ),
  };
  return readRecordHistory({ ...deps, auditLog }, {
    objectType: 'organization',
    objectId: organizationId,
    query,
    recorded: recordedNames,
    valueChanges: async (ids) => {
      const rows = await withSystemScope("organizations: an Organization's history, for an operator in its reach", () =>
        em.find(OrganizationValueChange, { organizationId, id: { $in: [...ids] } }),
      );
      return new Map(
        rows.map((row): [string, RecordValueChange] => [
          row.id,
          { before: { ...row.before }, after: { ...row.after } },
        ]),
      );
    },
    serve: async (entries: readonly RecordHistoryStates[]) => {
      const mayReadCustomFields = await deps.mayReadCustomFields();
      const named = await salesRepNames(deps.adminUsers, entries);
      return entries.map((entry) => ({
        before: named(mayReadCustomFields ? entry.before : withoutCustomFields(entry.before)),
        after: named(mayReadCustomFields ? entry.after : withoutCustomFields(entry.after)),
      }));
    },
  });
}

/**
 * The people of the sales representative entries of one page, by name, resolved now: `salesReps`
 * in place of the ids, `operationId` in place of the replacement's. A removed or unknown person is
 * named `null`, and is still an id.
 */
async function salesRepNames(
  adminUsers: Pick<AdminUserReadPort, 'findByIds'>,
  entries: readonly RecordHistoryStates[],
): Promise<(state: unknown) => unknown> {
  const wanted = [...new Set(entries.flatMap((entry) => [entry.before, entry.after]).flatMap((state) => ids(asObject(state)?.[SALES_REP_IDS])))];
  const people = wanted.length > 0 ? await adminUsers.findByIds(wanted) : [];
  const names = new Map(
    people.filter((person) => person.deletedAt === null).map((person) => [person.id, `${person.firstName} ${person.lastName}`.trim()]),
  );
  return (state) => {
    const record = asObject(state);
    if (record === null || !(SALES_REP_IDS in record)) return state;
    const { [SALES_REP_IDS]: held, [SALES_REP_OPERATION]: operationId, ...rest } = record;
    return {
      ...rest,
      salesReps: ids(held).map((adminUserId) => ({ adminUserId, name: names.get(adminUserId) ?? null })),
      ...(typeof operationId === 'string' ? { operationId } : {}),
    };
  };
}
