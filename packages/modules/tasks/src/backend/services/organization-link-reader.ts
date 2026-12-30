import { foldDiacritics, type OrganizationDetailsPort, type OrganizationRecord } from '@endora-commerce/contracts';
import { orgConstraintFor, orgInScope, type OrgConstraint } from '@endora-commerce/platform/tenancy';
import type { OwnerReadCheck } from './owner-read-permissions.js';

/** An Organization as a link, the link picker and a prefilled form name it. */
export interface OrganizationLinkOption {
  id: string;
  /** Its name. */
  label: string;
  /** A private customer's personal Organization (`specs/226-department-tasks/` FR-060). */
  personal: boolean;
}

export interface OrganizationLinkReaderDeps {
  /** `organizations`' read port — lazy, resolved per call. `organizations` cannot be switched off. */
  organizations: Pick<OrganizationDetailsPort, 'findByIds' | 'searchByName'>;
  /** `customers:read` or `customers:manage` — the pair the Organization's own screen asks for. */
  mayRead: OwnerReadCheck;
  /** The caller's reach; the ambient one by default. A test hands its own. */
  reach?: () => OrgConstraint;
}

function live(row: OrganizationRecord): boolean {
  return row.deletedAt === null && !row.mergedIntoOrganizationId;
}

function option(row: OrganizationRecord): OrganizationLinkOption {
  return { id: row.id, label: row.name, personal: row.isPersonal };
}

function matches(query: string, name: string): boolean {
  const needle = foldDiacritics(query).trim().toLowerCase();
  return needle === '' || foldDiacritics(name).toLowerCase().includes(needle);
}

/**
 * The **one** reader of Organizations for Tasks (`specs/226-department-tasks/`
 * R13): what a link to one shows, what the link picker and the list's filter
 * offer, which one may be linked, and which one prefills a new Task.
 *
 * An Organization is answered only when the caller
 *
 *  1. holds `customers:read` or `customers:manage` — asked first, so that
 *     without either nothing is asked of the port;
 *  2. reaches it — `orgConstraintFor()` / `orgInScope()`, the platform's own
 *     answer, which for a sales representative is built from the rule that
 *     guards `GET /admin/organizations/:id`, so a name is shown exactly when
 *     that screen opens;
 *  3. finds it live — neither deleted nor merged away.
 *
 * Otherwise it is absent, the three alike: a caller learns nothing about an
 * Organization they may not read, not even that it exists. The port checks no
 * reach (the Organization is the tenant, not a tenant-scoped row), so this is
 * where it is applied.
 */
export class OrganizationLinkReader {
  constructor(private readonly deps: OrganizationLinkReaderDeps) {}

  /** The Organizations of `ids` the caller may read, keyed by id. */
  async readable(ids: readonly string[]): Promise<Map<string, OrganizationLinkOption>> {
    const out = new Map<string, OrganizationLinkOption>();
    const unique = [...new Set(ids)];
    if (unique.length === 0 || !(await this.deps.mayRead())) return out;
    const reach = this.#reach();
    const reached = await Promise.all(unique.map((id) => orgInScope(id, reach)));
    const inReach = unique.filter((_, index) => reached[index]);
    if (inReach.length === 0) return out;
    for (const row of await this.deps.organizations.findByIds(inReach)) {
      if (live(row)) out.set(row.id, option(row));
    }
    return out;
  }

  /** The Organizations whose name holds `q` that the caller may read, by name, at most `limit`. */
  async search(q: string, limit: number): Promise<OrganizationLinkOption[]> {
    if (!(await this.deps.mayRead())) return [];
    const typed = q.trim();
    const reach = this.#reach();
    if (reach.kind === 'all') {
      return (await this.deps.organizations.searchByName(typed, limit, { liveOnly: true })).map(option);
    }
    if (reach.kind === 'excluded') {
      // A sales representative reaches every Organization nobody else governs
      // (issue #305), so the population is the platform's: the window widens
      // until a page holds `limit` in reach or the matches run out, as in CRM's
      // and Projects' Organization pickers.
      for (let window = limit * 2; ; window *= 2) {
        const page = await this.deps.organizations.searchByName(typed, window, { liveOnly: true });
        const reached = await Promise.all(page.map((row) => orgInScope(row.id, reach)));
        const inReach = page.filter((_, index) => reached[index]);
        if (inReach.length >= limit || page.length < window) return inReach.slice(0, limit).map(option);
      }
    }
    // A confined administrator: the allowed set is the population and the
    // search narrows it, never the other way round.
    const allowed =
      reach.kind === 'allowed' ? [...reach.organizationIds] : reach.organizationId ? [reach.organizationId] : [];
    if (allowed.length === 0) return [];
    return (await this.deps.organizations.findByIds(allowed))
      .filter((row) => live(row) && matches(typed, row.name))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map(option);
  }

  #reach(): OrgConstraint {
    return this.deps.reach ? this.deps.reach() : orgConstraintFor();
  }
}
