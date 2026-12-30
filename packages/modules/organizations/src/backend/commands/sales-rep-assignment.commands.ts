import type { EntityManager } from '@mikro-orm/postgresql';
import { ERROR_CODES, isUuidShape, type AdminUserReadPort, type HandoverMoveResult } from '@endora-commerce/contracts';
import type { Command } from '@endora-commerce/platform/commands';
import { HttpError } from '@endora-commerce/platform/http';
import { mergeWriteRefusal } from '@endora-commerce/platform/tenancy';
import { OrganizationSalesRepAssignment } from '../entities/organization-sales-rep-assignment.entity.js';
import { Organization } from '../entities/organization.entity.js';

/**
 * Sales-representative assignment as Commands (feature 008;
 * `specs/186-aggregate-ports/` research R-16.7): `organization.sales_rep_assign`
 * and `organization.sales_rep_unassign`, the action strings the hand audit in
 * `SalesRepAssignmentService` recorded, with the same state — `stateAfter`
 * (assign) or `stateBefore` (unassign) `{ adminUserId }`.
 *
 * An idempotent repeat — assigning an administrator already assigned, removing
 * an assignment that is not there — changes nothing and answers `skipAudit`, as
 * the hand audit recorded nothing for it. The admin routes, the service's
 * published `assign` / `unassign` and `organizationCommandPort` run these
 * factories. The D-260 refusal of a scoped administrator is not here: it is the
 * caller's gate (FR-009), and the admin routes keep it.
 */

export interface SalesRepAssignmentCommandInput {
  readonly organizationId: string;
  readonly adminUserId: string;
}

export interface AssignSalesRepCommandInput extends SalesRepAssignmentCommandInput {
  /** Who assigned; absent, the ambient administrator (`null` for the system actor). */
  readonly assignedByAdminUserId?: string | null | undefined;
}

export interface AssignSalesRepCommandDeps {
  /**
   * When given, an administrator id that names nobody is refused
   * `404 NOT_FOUND` ('Admin user not found.'), as the admin route refuses it.
   */
  readonly adminUsers?: Pick<AdminUserReadPort, 'findById'> | undefined;
}

/** What assign answers: the assignment row, and whether this call created it. */
export interface AssignSalesRepOutcome {
  readonly assignment: OrganizationSalesRepAssignment;
  readonly created: boolean;
}

export function makeAssignSalesRepCommand(
  deps: AssignSalesRepCommandDeps,
  input: AssignSalesRepCommandInput,
): Command<AssignSalesRepOutcome> {
  return {
    action: 'organization.sales_rep_assign',
    objectType: 'organization',
    objectId: input.organizationId,
    run: async ({ em, actor }) => {
      const org = isUuidShape(input.organizationId)
        ? await em.findOne(Organization, { id: input.organizationId })
        : null;
      if (!org) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Organization not found.');
      if (deps.adminUsers && !(isUuidShape(input.adminUserId) && (await deps.adminUsers.findById(input.adminUserId)))) {
        throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Admin user not found.');
      }
      const outcome = await writeSalesRepAssignment(em, {
        organization: org,
        adminUserId: input.adminUserId,
        assignedByAdminUserId:
          input.assignedByAdminUserId !== undefined ? input.assignedByAdminUserId : actor.actorAdminUserId,
      });
      if (!outcome.created) return { result: outcome, skipAudit: true };
      return { result: outcome, before: null, after: { adminUserId: input.adminUserId } };
    },
  };
}

/** Answers whether an assignment was removed; `false` (nothing there) records nothing. */
export function makeUnassignSalesRepCommand(input: SalesRepAssignmentCommandInput): Command<boolean> {
  return {
    action: 'organization.sales_rep_unassign',
    objectType: 'organization',
    objectId: input.organizationId,
    run: async ({ em }) => {
      const removed = await deleteSalesRepAssignment(em, input);
      if (!removed) return { result: false, skipAudit: true };
      return { result: true, before: { adminUserId: input.adminUserId }, after: null };
    },
  };
}

/**
 * The assignment row write, on the caller's unit of work. A sales
 * representative manages company Organizations, never a personal (B2C) one
 * (feature 051): `422 ORGANIZATION_PERSONAL`.
 */
export async function writeSalesRepAssignment(
  em: EntityManager,
  input: { organization: Organization | null; adminUserId: string; assignedByAdminUserId: string | null },
): Promise<AssignSalesRepOutcome> {
  const org = input.organization;
  if (org?.isPersonal) {
    // Issue #629 (#86) — the organization refuses a well-formed request: a
    // code of its own, the token naming the action.
    throw new HttpError(
      422,
      ERROR_CODES.ORGANIZATION_PERSONAL,
      'A sales representative cannot be assigned to a personal (individual) organization.',
      { code: 'sales_rep', organizationId: org.id, organizationName: org.name },
    );
  }
  const organizationId = org?.id;
  if (organizationId === undefined) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Organization not found.');
  const existing = await em.findOne(OrganizationSalesRepAssignment, { organizationId, adminUserId: input.adminUserId });
  if (existing) return { assignment: existing, created: false };
  const row = em.create(OrganizationSalesRepAssignment, {
    organizationId,
    adminUserId: input.adminUserId,
    assignedByAdminUserId: input.assignedByAdminUserId,
  });
  em.persist(row);
  await em.flush();
  return { assignment: row, created: true };
}

/** Removes the assignment row on the caller's unit of work; `false` when there is none. */
export async function deleteSalesRepAssignment(
  em: EntityManager,
  input: SalesRepAssignmentCommandInput,
): Promise<boolean> {
  if (!isUuidShape(input.organizationId) || !isUuidShape(input.adminUserId)) return false;
  const existing = await em.findOne(OrganizationSalesRepAssignment, {
    organizationId: input.organizationId,
    adminUserId: input.adminUserId,
  });
  if (!existing) return false;
  await em.remove(existing).flush();
  return true;
}

// --- replacement (`specs/228-bulk-owner-reassignment/` FR-002, FR-003, FR-018, research R-9) ---

export interface ReplaceSalesRepsCommandInput {
  readonly organizationId: string;
  /** The person who takes over. */
  readonly toAdminUserId: string;
  /** The people replaced; empty: only an organisation with nobody gets the recipient (FR-005). */
  readonly replaceAdminUserIds: readonly string[];
  /** Shared by every record of one action, carried in the entry's after-state (FR-029). */
  readonly operationId: string;
}

export interface ReplaceSalesRepsCommandDeps {
  readonly adminUsers: Pick<AdminUserReadPort, 'findById'>;
}

/** What a replacement did, and whom it took the organisation from (empty unless moved). */
export type ReplaceSalesRepsOutcome = HandoverMoveResult & { readonly replacedAdminUserIds: readonly string[] };

interface LockedRepresentative {
  readonly id: string;
  readonly admin_user_id: string;
}

/** `422 ORGANIZATION_SALES_REP_NOT_ELIGIBLE`: the recipient is inactive, removed or unknown. */
export function salesRepNotEligible(): HttpError {
  return new HttpError(
    422,
    ERROR_CODES.ORGANIZATION_SALES_REP_NOT_ELIGIBLE,
    'The chosen person cannot become a sales representative: they are inactive or no longer exist.',
  );
}

/**
 * `organization.sales_rep_replace`: the people named leave the organisation's representatives and
 * `toAdminUserId` takes the earliest place of theirs and of their own, in **one** transaction and
 * **one** entry (FR-018). The organisation has a representative after every statement — the
 * recipient is written before anybody is deleted — so the reach governor's statement triggers never
 * see it ungoverned, and an organisation with none would be open to every sales representative.
 *
 * - Only this organisation: a branch moves only if it is selected itself.
 * - Under the organisation's row lock and its assignment rows' locks, the rows are read again, so a
 *   person who left meanwhile is noticed: held by none of those named, it is `unchanged` when the
 *   recipient is a representative and `no_longer_held` otherwise, and nothing is written (FR-006).
 *   An organisation with nobody gets the recipient (FR-005).
 * - Refusals, before any write: an unknown, deleted or merged-away organisation `404 NOT_FOUND`
 *   (one answer for all three); a personal one `422 ORGANIZATION_PERSONAL`; one being merged
 *   `409 RECORD_MERGE_IN_PROGRESS`; an inactive, removed or unknown recipient
 *   `422 ORGANIZATION_SALES_REP_NOT_ELIGIBLE` (checked again here, as each record is written).
 * - Entry: before `{ adminUserIds }` the people removed, after `{ adminUserIds: [recipient],
 *   operationId }` — identifiers only (`specs/conventions/audit-state.md`). No event: none of the
 *   representative actions sends one, and none is hookable.
 *
 * Like the single assignment, the D-260 refusal of a scoped administrator is the caller's gate.
 */
export function makeReplaceSalesRepsCommand(
  deps: ReplaceSalesRepsCommandDeps,
  input: ReplaceSalesRepsCommandInput,
): Command<ReplaceSalesRepsOutcome> {
  return {
    action: 'organization.sales_rep_replace',
    objectType: 'organization',
    objectId: input.organizationId,
    run: async ({ em, actor }) => {
      const notFound = () => new HttpError(404, ERROR_CODES.NOT_FOUND, 'Organization not found.');
      if (!isUuidShape(input.organizationId)) throw notFound();
      const [org] = await em.execute<Array<{ id: string; name: string; is_personal: boolean }>>(
        `select "id", "name", "is_personal" from "organizations" where "id" = ? and "deleted_at" is null for no key update`,
        [input.organizationId],
      );
      if (!org) throw notFound();
      if (org.is_personal) {
        throw new HttpError(
          422,
          ERROR_CODES.ORGANIZATION_PERSONAL,
          'A sales representative cannot be assigned to a personal (individual) organization.',
          { code: 'sales_rep', organizationId: org.id, organizationName: org.name },
        );
      }
      const merging = mergeWriteRefusal('organization', org.id);
      if (merging !== null) throw merging;
      const recipient = isUuidShape(input.toAdminUserId) ? await deps.adminUsers.findById(input.toAdminUserId) : null;
      if (!recipient || recipient.status !== 'active' || recipient.deletedAt !== null) throw salesRepNotEligible();

      const rows = await em.execute<LockedRepresentative[]>(
        `select "id", "admin_user_id" from "organization_sales_rep_assignments" where "organization_id" = ?
          order by "ordered_at", "admin_user_id", "id" for update`,
        [org.id],
      );
      const named = new Set(input.replaceAdminUserIds);
      const held = rows.filter((row) => named.has(row.admin_user_id));
      const own = rows.find((row) => row.admin_user_id === input.toAdminUserId);
      if (rows.length > 0 && held.length === 0) {
        return {
          result: own ? { outcome: 'unchanged', replacedAdminUserIds: [] } : { outcome: 'skipped', reason: 'no_longer_held', replacedAdminUserIds: [] },
          skipAudit: true,
        };
      }

      // The earliest place of those replaced and of the recipient's own, computed in SQL so no
      // precision is lost on the way through JavaScript. With nobody there, the column's default.
      const places = [...held.map((row) => row.id), ...(own ? [own.id] : [])];
      if (own) {
        await em.execute(
          `update "organization_sales_rep_assignments" set "ordered_at" =
             (select min("ordered_at") from "organization_sales_rep_assignments" where "id" in (?))
            where "id" = ?`,
          [places, own.id],
        );
      } else if (places.length > 0) {
        await em.execute(
          `insert into "organization_sales_rep_assignments" ("id", "organization_id", "admin_user_id", "assigned_by_admin_user_id", "created_at", "ordered_at")
           select gen_random_uuid(), ?, ?, ?, now(), min("ordered_at") from "organization_sales_rep_assignments" where "id" in (?)`,
          [org.id, input.toAdminUserId, actor.actorAdminUserId, places],
        );
      } else {
        await em.execute(
          `insert into "organization_sales_rep_assignments" ("id", "organization_id", "admin_user_id", "assigned_by_admin_user_id", "created_at", "ordered_at")
           values (gen_random_uuid(), ?, ?, ?, now(), now())`,
          [org.id, input.toAdminUserId, actor.actorAdminUserId],
        );
      }
      // Only now, with the recipient in place, do the others go.
      if (held.length > 0) {
        await em.execute(`delete from "organization_sales_rep_assignments" where "id" in (?)`, [held.map((row) => row.id)]);
      }
      const replacedAdminUserIds = held.map((row) => row.admin_user_id);
      return {
        result: { outcome: 'moved', replacedAdminUserIds },
        before: { adminUserIds: replacedAdminUserIds },
        after: { adminUserIds: [input.toAdminUserId], operationId: input.operationId },
      };
    },
  };
}
