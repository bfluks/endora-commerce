import { describe, expect, it } from 'vitest';
import type { OrganizationRecord } from '@endora-commerce/contracts';
import type { OrgConstraint } from '@endora-commerce/platform/tenancy';
import { OrganizationLinkReader } from './organization-link-reader.js';

const A = '00000000-0000-4000-8000-000000226a01';
const B = '00000000-0000-4000-8000-000000226a02';
const C = '00000000-0000-4000-8000-000000226a03';

function organization(id: string, name: string, extra: Partial<OrganizationRecord> = {}): OrganizationRecord {
  return {
    id,
    name,
    isPersonal: false,
    deletedAt: null,
    mergedIntoOrganizationId: null,
    ...extra,
  } as OrganizationRecord;
}

/** An `excluded` reach (a sales representative) that leaves out `excluded`. */
function excluding(...excluded: string[]): OrgConstraint {
  return {
    kind: 'excluded',
    excludedOrganizationsQuery: { sql: 'select x from "reach"(?::uuid) as x', params: ['rep'] },
    loadReach: async () => ({ excludedOrganizationIds: excluded, assignedOrganizationIds: [] }),
  };
}

/**
 * The organizations port over a fixed population, ordered by name: deleted
 * and merged ones are answered by id, and left out of a search asked
 * `liveOnly`, as the port promises.
 */
function portOver(population: OrganizationRecord[]) {
  const live = (row: OrganizationRecord) => row.deletedAt === null && !row.mergedIntoOrganizationId;
  const windows: number[] = [];
  return {
    windows,
    port: {
      findByIds: async (ids: readonly string[]) => population.filter((row) => ids.includes(row.id)),
      searchByName: async (query: string, limit: number, options?: { liveOnly?: boolean }) => {
        windows.push(limit);
        return population
          .filter((row) => (options?.liveOnly ? live(row) : true))
          .filter((row) => row.name.toLowerCase().includes(query.toLowerCase()))
          .sort((x, y) => x.name.localeCompare(y.name))
          .slice(0, limit);
      },
    },
  };
}

const refusingPort = {
  findByIds: async (): Promise<never> => {
    throw new Error('the port must not be asked');
  },
  searchByName: async (): Promise<never> => {
    throw new Error('the port must not be asked');
  },
};

const THREE = [organization(A, 'Alpha'), organization(B, 'Beta'), organization(C, 'Gamma')];

/**
 * `specs/226-department-tasks/` R13 — which Organization a Task may link and
 * name: the reader holds `customers:read` or `customers:manage`, and the
 * Organization is within their reach (`orgConstraintFor()` / `orgInScope()`),
 * live, and named by its name; a personal one is marked.
 */
describe('OrganizationLinkReader', () => {
  it.each<[string, OrgConstraint, string[]]>([
    ['all', { kind: 'all' }, [A, B, C]],
    ['excluded', excluding(B), [A, C]],
    ['allowed set', { kind: 'allowed', organizationIds: [A, C] }, [A, C]],
    ['single', { kind: 'single', organizationId: B }, [B]],
    ['none', { kind: 'allowed', organizationIds: [] }, []],
  ])('answers by id, and offers in a search, only what the reach holds: %s', async (_name, reach, expected) => {
    const { port } = portOver(THREE);
    const reader = new OrganizationLinkReader({ organizations: port, mayRead: async () => true, reach: () => reach });
    expect([...(await reader.readable([A, B, C])).keys()].sort()).toEqual(expected);
    expect((await reader.search('', 20)).map((option) => option.id).sort()).toEqual(expected);
  });

  it('widens a search until the page is full when the reach excludes the first matches', async () => {
    const names = ['Acme 1', 'Acme 2', 'Acme 3', 'Acme 4', 'Acme 5', 'Acme 6', 'Acme 7', 'Acme 8', 'Acme 9'];
    const population = names.map((name, index) => organization(`00000000-0000-4000-8000-00000022600${index + 1}`, name));
    const { port, windows } = portOver(population);
    // The first six by name belong to somebody else.
    const reader = new OrganizationLinkReader({
      organizations: port,
      mayRead: async () => true,
      reach: () => excluding(...population.slice(0, 6).map((row) => row.id)),
    });
    expect((await reader.search('acme', 2)).map((option) => option.label)).toEqual(['Acme 7', 'Acme 8']);
    expect(windows.length).toBeGreaterThan(1);
    // A page that runs out of matches answers what it found.
    expect((await reader.search('acme', 5)).map((option) => option.label)).toEqual(['Acme 7', 'Acme 8', 'Acme 9']);
  });

  it('asks the port nothing for a reader without either read code', async () => {
    const reader = new OrganizationLinkReader({ organizations: refusingPort, mayRead: async () => false, reach: () => ({ kind: 'all' }) });
    expect(await reader.readable([A])).toEqual(new Map());
    expect(await reader.search('Alpha', 20)).toEqual([]);
  });

  it('does not answer a deleted or a merged-away Organization, by id or in a search', async () => {
    const { port } = portOver([
      organization(A, 'Alpha'),
      organization(B, 'Beta', { deletedAt: new Date('2026-12-01T00:00:00Z') }),
      organization(C, 'Gamma', { mergedIntoOrganizationId: A }),
    ]);
    for (const reach of [{ kind: 'all' } as const, { kind: 'allowed', organizationIds: [A, B, C] } as const]) {
      const reader = new OrganizationLinkReader({ organizations: port, mayRead: async () => true, reach: () => reach });
      expect([...(await reader.readable([A, B, C])).keys()]).toEqual([A]);
      expect((await reader.search('', 20)).map((option) => option.id)).toEqual([A]);
    }
  });

  it('names an Organization by its name and marks a personal one', async () => {
    const { port } = portOver([organization(A, 'Acme'), organization(B, 'Jan Kowalski', { isPersonal: true })]);
    const reader = new OrganizationLinkReader({ organizations: port, mayRead: async () => true, reach: () => ({ kind: 'all' }) });
    expect(await reader.readable([A, B])).toEqual(
      new Map([
        [A, { id: A, label: 'Acme', personal: false }],
        [B, { id: B, label: 'Jan Kowalski', personal: true }],
      ]),
    );
    expect(await reader.search('kowal', 20)).toEqual([{ id: B, label: 'Jan Kowalski', personal: true }]);
  });
});
