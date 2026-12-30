import { describe, expect, it } from 'vitest';
import {
  nextStoredLayout,
  resolveLayout,
  withContextualColumn,
  type LayoutColumn,
} from '@endora-commerce/admin-kit/components';

/**
 * `specs/227-list-layouts/` research R1 and R2 — which columns a list draws, and
 * what it stores after a change, from its offered columns and a stored layout.
 * Pure: the store and the dialog are proven in `kit-list-layout.test.tsx`.
 */

interface Row {
  id: string;
}

function column(id: string, extra: Partial<LayoutColumn<Row>> = {}): LayoutColumn<Row> {
  return { id, header: id, label: id, builtIn: true, render: () => id, ...extra };
}

// Built-in: name, status, vat. Offered beside them: city, address.
const OFFERED: LayoutColumn<Row>[] = [
  column('name', { identifying: true, primary: true }),
  column('status'),
  column('vat', { hideOnMobile: true }),
  column('city', { builtIn: false }),
  column('address', { builtIn: false, hideOnMobile: true }),
];
const ids = (columns: readonly { id: string }[]): string[] => columns.map((c) => c.id);

describe('resolveLayout (FR-002, FR-005 to FR-007)', () => {
  it('draws the built-in layout, in array order, when nothing is stored', () => {
    const layout = resolveLayout(OFFERED, null);
    expect(layout.source).toBe('built-in');
    expect(ids(layout.columns)).toEqual(['name', 'status', 'vat']);
  });

  it('draws an own layout over the built-in one, in its order', () => {
    const layout = resolveLayout(OFFERED, ['name', 'city', 'status']);
    expect(layout.source).toBe('own');
    expect(ids(layout.columns)).toEqual(['name', 'city', 'status']);
    expect(layout.shown).toEqual(['name', 'city', 'status']);
  });

  it('falls through to the built-in layout when nothing stored is offered', () => {
    const layout = resolveLayout(OFFERED, ['cf.region', 'salesperson']);
    expect(layout.source).toBe('built-in');
    expect(ids(layout.columns)).toEqual(['name', 'status', 'vat']);
  });

  it('does not draw an unavailable id, and offers a column the layout does not name without showing it', () => {
    const layout = resolveLayout(OFFERED, ['name', 'cf.region', 'status']);
    expect(ids(layout.columns)).toEqual(['name', 'status']);
    expect(layout.entries.map((e) => [e.id, e.shown])).toEqual([
      ['name', true],
      ['status', true],
      ['vat', false],
      ['city', false],
      ['address', false],
    ]);
  });

  it('draws a missing identifying column first', () => {
    expect(ids(resolveLayout(OFFERED, ['status', 'city']).columns)).toEqual(['name', 'status', 'city']);
  });

  it('applies `hideOnMobile` in the built-in layout and not in an own one', () => {
    const builtIn = resolveLayout(OFFERED, null);
    expect(builtIn.columns.find((c) => c.id === 'vat')?.hideOnMobile).toBe(true);
    const own = resolveLayout(OFFERED, ['name', 'vat', 'address']);
    expect(own.columns.map((c) => Boolean(c.hideOnMobile))).toEqual([false, false, false]);
    expect(own.columns.find((c) => c.id === 'name')?.primary).toBe(true);
  });
});

describe('resolveLayout with an applied saved view (FR-014 to FR-016)', () => {
  it('draws an unordered view in built-in order over the own layout, and keeps `hideOnMobile` for it', () => {
    const layout = resolveLayout(OFFERED, ['name', 'city'], { columns: ['address', 'vat', 'name'], ordered: false });
    expect(layout.source).toBe('view');
    expect(ids(layout.columns)).toEqual(['name', 'vat', 'address']);
    expect(layout.shown).toEqual(['name', 'vat', 'address']);
    expect(layout.columns.map((c) => Boolean(c.hideOnMobile))).toEqual([false, true, true]);
  });

  it('draws an ordered view in its own order, every column on the phone card', () => {
    const layout = resolveLayout(OFFERED, null, { columns: ['address', 'vat', 'name'], ordered: true });
    expect(ids(layout.columns)).toEqual(['address', 'vat', 'name']);
    expect(layout.columns.map((c) => Boolean(c.hideOnMobile))).toEqual([false, false, false]);
  });

  it('adds no layer for a view that names no offered column', () => {
    for (const columns of [[], ['retired', 'cf.gone']]) {
      const layout = resolveLayout(OFFERED, ['name', 'city'], { columns, ordered: false });
      expect(layout.source).toBe('own');
      expect(ids(layout.columns)).toEqual(['name', 'city']);
    }
    expect(resolveLayout(OFFERED, null, { columns: [], ordered: true }).source).toBe('built-in');
  });

  it('draws a missing identifying column first, as for any layout', () => {
    expect(ids(resolveLayout(OFFERED, null, { columns: ['city', 'status'], ordered: true }).columns)).toEqual([
      'name',
      'city',
      'status',
    ]);
  });
});

describe('nextStoredLayout (FR-005)', () => {
  it('keeps an unavailable id behind the stored neighbour it followed, across a change', () => {
    // `cf.region` is off for now (module off, mark removed); the reader moves status first and shows city.
    expect(
      nextStoredLayout(['name', 'cf.region', 'status'], OFFERED, ['status', 'name', 'city']),
    ).toEqual(['status', 'name', 'cf.region', 'city']);
  });

  it('keeps an unavailable id that led the layout at the front, and a run of them in order', () => {
    expect(nextStoredLayout(['cf.a', 'cf.b', 'name', 'status'], OFFERED, ['name'])).toEqual([
      'cf.a',
      'cf.b',
      'name',
    ]);
  });

  it('follows a hidden neighbour further back, and does not keep the hidden column', () => {
    expect(nextStoredLayout(['name', 'status', 'cf.region', 'vat'], OFFERED, ['name', 'vat'])).toEqual([
      'name',
      'cf.region',
      'vat',
    ]);
  });

  it('keeps unavailable ids of a stored layout that fell through', () => {
    expect(nextStoredLayout(['cf.region'], OFFERED, ['name', 'status'])).toEqual(['cf.region', 'name', 'status']);
  });

  it('drops unavailable ids first, the last ones first, when the layout would pass 100', () => {
    const many = Array.from({ length: 98 }, (_, i) => `cf.f${i}`);
    const next = nextStoredLayout(['name', ...many], OFFERED, ['name', 'status', 'vat', 'city']);
    expect(next).toHaveLength(100);
    expect(next).toEqual(['name', ...many.slice(0, 96), 'status', 'vat', 'city']);
  });
});

describe('withContextualColumn (FR-008)', () => {
  const waiting = column('waiting');
  it('puts the column after its anchor, or last when the anchor is hidden', () => {
    expect(ids(withContextualColumn(resolveLayout(OFFERED, null).columns, waiting, 'status'))).toEqual([
      'name',
      'status',
      'waiting',
      'vat',
    ]);
    expect(ids(withContextualColumn(resolveLayout(OFFERED, ['name', 'vat']).columns, waiting, 'status'))).toEqual([
      'name',
      'vat',
      'waiting',
    ]);
  });
});
