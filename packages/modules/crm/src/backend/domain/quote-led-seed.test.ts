import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { QUOTE_LED_SEED_NAMES, QUOTE_LED_SEED_STAGES, planQuoteLedSeed } from './quote-led-seed.js';

const stock = [
  { code: 'new', kind: 'open' },
  { code: 'negotiation', kind: 'open' },
  { code: 'won', kind: 'won' },
  { code: 'lost', kind: 'lost' },
];

function bundle(locale: 'en' | 'pl'): Record<string, string> {
  return JSON.parse(readFileSync(new URL(`../../../i18n/${locale}.json`, import.meta.url), 'utf8')) as Record<string, string>;
}

describe('planQuoteLedSeed — research R-05', () => {
  it('on a stock workflow: five stages added, won and lost recognised, ten mappings', () => {
    const plan = planQuoteLedSeed({ stages: stock, mappedTriggers: new Set(), edges: new Set() });
    expect(plan.createStages.map((stage) => stage.code)).toEqual(['shared', 'being_changed', 'expired', 'superseded', 'discarded']);
    expect(plan.recognised).toEqual(['won', 'lost']);
    expect(plan.kindMismatch).toEqual([]);
    expect(plan.mappings).toHaveLength(10);
    expect(plan.mappings).toContainEqual({ triggerCode: 'accepted', opportunityStatusCode: 'won' });
    // `specs/219-quote-base-document/` FR-033 — the eighth trigger is mapped to the stage seeded for it.
    expect(plan.mappings).toContainEqual({ triggerCode: 'superseded', opportunityStatusCode: 'superseded' });
    expect(plan.mappings).toContainEqual({ triggerCode: 'draft_discarded', opportunityStatusCode: 'discarded' });
  });

  it('adds an edge from every open stage, the seeded one included, to every target and superseded', () => {
    const plan = planQuoteLedSeed({ stages: stock, mappedTriggers: new Set(), edges: new Set(['new>won']) });
    const edges = plan.edges.map((edge) => `${edge.fromStatusCode}>${edge.toStatusCode}`);
    expect(edges).not.toContain('new>won');
    expect(edges).toContain('negotiation>won');
    expect(edges).toContain('shared>superseded');
    expect(edges).toContain('new>shared');
    expect(edges).not.toContain('shared>shared');
    expect(edges.every((edge) => !edge.startsWith('won>') && !edge.startsWith('lost>'))).toBe(true);
  });

  it('a code that exists with another kind is used for nothing, and its trigger stays unmapped', () => {
    const plan = planQuoteLedSeed({
      stages: [...stock, { code: 'expired', kind: 'open' }],
      mappedTriggers: new Set(),
      edges: new Set(),
    });
    expect(plan.kindMismatch).toEqual(['expired']);
    expect(plan.createStages.map((stage) => stage.code)).not.toContain('expired');
    expect(plan.mappings.map((mapping) => mapping.triggerCode)).not.toContain('expired');
    expect(plan.edges.map((edge) => edge.toStatusCode)).not.toContain('expired');
  });

  it('219 — a superseded stage of another kind leaves the superseded trigger unmapped', () => {
    const plan = planQuoteLedSeed({ stages: [...stock, { code: 'superseded', kind: 'lost' }], mappedTriggers: new Set(), edges: new Set() });
    expect(plan.kindMismatch).toEqual(['superseded']);
    expect(plan.mappings.map((mapping) => mapping.triggerCode)).not.toContain('superseded');
  });

  it('never overwrites a trigger an operator mapped', () => {
    const plan = planQuoteLedSeed({ stages: stock, mappedTriggers: new Set(['accepted']), edges: new Set() });
    expect(plan.mappings.map((mapping) => mapping.triggerCode)).not.toContain('accepted');
    expect(plan.mappings).toHaveLength(9);
  });

  it('specs/225-quote-decline-reasons — adds the open stage being_changed after shared, maps the two change triggers, and joins it both ways', () => {
    const plan = planQuoteLedSeed({ stages: stock, mappedTriggers: new Set(), edges: new Set() });
    expect(plan.createStages.slice(0, 2)).toEqual([
      { code: 'shared', kind: 'open' },
      { code: 'being_changed', kind: 'open' },
    ]);
    expect(plan.mappings).toContainEqual({ triggerCode: 'change_requested', opportunityStatusCode: 'being_changed' });
    expect(plan.mappings).toContainEqual({ triggerCode: 'change_answered', opportunityStatusCode: 'shared' });
    const edges = plan.edges.map((edge) => `${edge.fromStatusCode}>${edge.toStatusCode}`);
    for (const edge of ['shared>being_changed', 'being_changed>shared', 'being_changed>lost', 'being_changed>won', 'new>being_changed']) {
      expect(edges).toContain(edge);
    }
  });

  it('specs/225-quote-decline-reasons — a being_changed stage of another kind leaves change_requested unmapped, and change_answered still maps', () => {
    const plan = planQuoteLedSeed({ stages: [...stock, { code: 'being_changed', kind: 'lost' }], mappedTriggers: new Set(), edges: new Set() });
    expect(plan.kindMismatch).toEqual(['being_changed']);
    expect(plan.mappings.map((mapping) => mapping.triggerCode)).not.toContain('change_requested');
    expect(plan.mappings).toContainEqual({ triggerCode: 'change_answered', opportunityStatusCode: 'shared' });
    expect(plan.edges.map((edge) => edge.toStatusCode)).not.toContain('being_changed');
  });

  it.each(['en', 'pl'] as const)('names every seeded stage in %s, as the bundle does', (locale) => {
    const messages = bundle(locale);
    for (const stage of QUOTE_LED_SEED_STAGES) {
      expect(QUOTE_LED_SEED_NAMES[locale][stage.code]).toBe(messages[`seed.stage.${stage.code}`]);
    }
  });
});
