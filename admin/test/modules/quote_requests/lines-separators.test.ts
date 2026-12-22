import { describe, expect, it } from 'vitest';
import type { LineGroup, QuoteRequestSeparator } from '@endora-commerce/contracts';
import {
  draftToBody,
  insertSeparator,
  isSeparatorDraft,
  moveSeparator,
  placeSeparators,
  readViewSections,
  removeSeparator,
  renameSeparator,
  separatorTitleError,
  type SeparatorDraft,
} from '../../../../packages/modules/quote_requests/src/admin/lines/separators';

/**
 * `specs/208-quote-line-editing/` T064 (FR-020 – FR-022; contracts/admin-ui.md §3) — separators in
 * the editor's flat list, the body the server takes from it, and the read view's display order.
 */

interface Line {
  key: string;
  groupKey: string | null;
}

const G1 = '00000000-0000-4000-8000-000000000a01';
const G2 = '00000000-0000-4000-8000-000000000a02';
const S = (n: number): string => `00000000-0000-4000-8000-000000000b0${n}`;

const stored = (n: number, groupId: string | null, lineIndex: number, ordinal = 0): QuoteRequestSeparator => ({
  id: S(n),
  title: `Sep ${n}`,
  groupId,
  lineIndex,
  ordinal,
});

const keys = (rows: ReadonlyArray<Line | SeparatorDraft>): string[] => rows.map((row) => row.key);

/** Editor group keys are the stored group ids on a saved quote. */
const groupKeyOf = (groupId: string | null): string | null => groupId;

const LINES: Line[] = [
  { key: 'a1', groupKey: G1 },
  { key: 'a2', groupKey: G1 },
  { key: 'u1', groupKey: null },
  { key: 'u2', groupKey: null },
];

describe('208 — placeSeparators (stored → editor list)', () => {
  it('puts each separator before the lineIndex-th product line of its section, the end slot after the last', () => {
    const rows = placeSeparators(
      LINES,
      [stored(1, G1, 1), stored(2, null, 0), stored(3, null, 2), stored(4, G1, 0, 1), stored(5, G1, 0, 0)],
      groupKeyOf,
    );
    expect(keys(rows)).toEqual([`sep:${S(5)}`, `sep:${S(4)}`, 'a1', `sep:${S(1)}`, 'a2', `sep:${S(2)}`, 'u1', 'u2', `sep:${S(3)}`]);
    const first = rows[0] as SeparatorDraft;
    expect(first).toEqual({ kind: 'separator', key: `sep:${S(5)}`, id: S(5), title: 'Sep 5', groupKey: G1 });
  });

  it('keeps a separator of a section with no product line, with its group', () => {
    const rows = placeSeparators(LINES, [stored(1, G2, 0)], groupKeyOf);
    expect(rows.at(-1)).toMatchObject({ kind: 'separator', groupKey: G2 });
  });

  it('round-trips: the body of the placed list answers the stored placement', () => {
    const separators = [stored(1, G1, 1), stored(2, null, 0), stored(3, null, 2), stored(4, G2, 0)];
    const body = draftToBody(placeSeparators(LINES, separators, groupKeyOf));
    expect(body.lines).toEqual(LINES);
    expect(body.separators).toEqual([
      { id: S(1), title: 'Sep 1', groupKey: G1, lineIndex: 1 },
      { id: S(2), title: 'Sep 2', groupKey: null, lineIndex: 0 },
      { id: S(3), title: 'Sep 3', groupKey: null, lineIndex: 2 },
      { id: S(4), title: 'Sep 4', groupKey: G2, lineIndex: 0 },
    ]);
  });
});

describe('208 — draftToBody (editor list → body)', () => {
  it('lineIndex counts the product lines before it in its own section only', () => {
    const rows: Array<Line | SeparatorDraft> = [
      { key: 'a1', groupKey: G1 },
      { key: 'u1', groupKey: null },
      { kind: 'separator', key: 'n1', groupKey: G1, title: ' Lighting ' },
      { key: 'u2', groupKey: null },
      { kind: 'separator', key: 'n2', groupKey: null, title: 'Cables' },
      { kind: 'separator', key: 'n3', groupKey: null, title: 'More' },
      { key: 'a2', groupKey: G1 },
    ];
    expect(draftToBody(rows)).toEqual({
      lines: [
        { key: 'a1', groupKey: G1 },
        { key: 'u1', groupKey: null },
        { key: 'u2', groupKey: null },
        { key: 'a2', groupKey: G1 },
      ],
      separators: [
        { title: 'Lighting', groupKey: G1, lineIndex: 1 },
        { title: 'Cables', groupKey: null, lineIndex: 2 },
        { title: 'More', groupKey: null, lineIndex: 2 },
      ],
    });
  });

  it('reads a group key the editor does not know as ungrouped, as the editor does', () => {
    const rows: Array<Line | SeparatorDraft> = [
      { key: 'x1', groupKey: 'gone' },
      { kind: 'separator', key: 'n1', groupKey: 'gone', title: 'T' },
      { key: 'u1', groupKey: null },
    ];
    const body = draftToBody(rows, { groupKeys: [G1] });
    expect(body.separators).toEqual([{ title: 'T', groupKey: null, lineIndex: 1 }]);
    expect(body.lines.map((line) => line.groupKey)).toEqual([null, null]);
  });

  // Defect: the screens drop blank lines (no product picked) after building the body, so a separator
  // after a blank line kept a lineIndex counting it and the server refused it as past the section's end,
  // or placed it one line too late.
  it('lineIndex counts only the lines the caller sends', () => {
    type Draft = Line & { productId: string };
    const rows: Array<Draft | SeparatorDraft> = [
      { key: 'a1', groupKey: G1, productId: 'p1' },
      { key: 'blank', groupKey: G1, productId: '' },
      { kind: 'separator', key: 'n1', groupKey: G1, title: 'Mid' },
      { key: 'a2', groupKey: G1, productId: 'p2' },
      { key: 'blank2', groupKey: G1, productId: '' },
      { kind: 'separator', key: 'n2', groupKey: G1, title: 'End' },
    ];
    const body = draftToBody(rows, { sends: (line) => line.productId !== '' });
    expect(body.lines.map((line) => line.key)).toEqual(['a1', 'a2']);
    expect(body.separators.map((separator) => separator.lineIndex)).toEqual([1, 2]);
  });
});

describe('208 — separator draft operations', () => {
  const base: Array<Line | SeparatorDraft> = [
    { key: 'a1', groupKey: G1 },
    { key: 'a2', groupKey: G1 },
    { key: 'u1', groupKey: null },
  ];

  it('insert appends to the end of its section, or before a named row', () => {
    const atEnd = insertSeparator(base, { key: 'n1', groupKey: G1 });
    expect(keys(atEnd)).toEqual(['a1', 'a2', 'n1', 'u1']);
    expect(atEnd[2]).toEqual({ kind: 'separator', key: 'n1', groupKey: G1, title: '' });
    expect(keys(insertSeparator(base, { key: 'n2', groupKey: G1, beforeKey: 'a2', title: 'X' }))).toEqual(['a1', 'n2', 'a2', 'u1']);
    // A section with no row yet: at the end of the list, in its group.
    expect(insertSeparator(base, { key: 'n3', groupKey: G2 }).at(-1)).toMatchObject({ key: 'n3', groupKey: G2 });
    expect(draftToBody(atEnd).separators).toEqual([{ title: '', groupKey: G1, lineIndex: 2 }]);
  });

  it('rename, move to another section and remove touch only the separator named', () => {
    const withSep = insertSeparator(base, { key: 'n1', groupKey: G1, beforeKey: 'a1', title: 'Old' });
    const renamed = renameSeparator(withSep, 'n1', 'New');
    expect(renamed.find(isSeparatorDraft)).toMatchObject({ key: 'n1', title: 'New' });

    const moved = moveSeparator(renamed, 'n1', null);
    expect(keys(moved)).toEqual(['a1', 'a2', 'u1', 'n1']);
    expect(draftToBody(moved).separators).toEqual([{ title: 'New', groupKey: null, lineIndex: 1 }]);

    const removed = removeSeparator(moved, 'n1');
    expect(removed).toEqual(base);
    // A product line's key is never treated as a separator.
    expect(removeSeparator(base, 'a1')).toEqual(base);
    expect(renameSeparator(base, 'a1', 'X')).toEqual(base);
  });

  it('separatorTitleError: 1–120 characters after trimming', () => {
    expect(separatorTitleError('')).toBe('required');
    expect(separatorTitleError('   ')).toBe('required');
    expect(separatorTitleError('A')).toBeNull();
    expect(separatorTitleError(` ${'x'.repeat(120)} `)).toBeNull();
    expect(separatorTitleError('x'.repeat(121))).toBe('tooLong');
  });
});

describe('208 — readViewSections (read view display order)', () => {
  const group = (id: string, name: string, position: number): LineGroup => ({ id, name, position });
  const line = (id: string, groupId: string | null, position: number) => ({ id, groupId, position });

  it('no group: one section without heading, separators at their positions', () => {
    const sections = readViewSections([], [line('l1', null, 0), line('l2', null, 1)], [stored(1, null, 1), stored(2, null, 5)]);
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({ key: 'all', heading: null, emptyOfLines: false });
    expect(sections[0]!.rows.map((row) => (row.kind === 'line' ? row.line.id : row.separator.id))).toEqual(['l1', S(1), 'l2', S(2)]);
  });

  it('groups by name, ungrouped last under an empty heading; an empty group shows only when it holds a separator', () => {
    const sections = readViewSections(
      [group(G1, 'Hall', 0), group(G2, 'Empty', 1), group('00000000-0000-4000-8000-000000000a03', 'Bare', 2)],
      [line('l1', G1, 0), line('u1', null, 0)],
      [stored(1, G2, 0), stored(2, G1, 0)],
    );
    expect(sections.map((s) => [s.heading, s.emptyOfLines])).toEqual([
      ['Hall', false],
      ['Empty', true],
      ['', false],
    ]);
    expect(sections[1]!.rows).toEqual([{ kind: 'separator', separator: stored(1, G2, 0) }]);
  });

  it('a quote whose only group is empty but holds a separator still shows headings', () => {
    const sections = readViewSections([group(G1, 'Hall', 0)], [line('u1', null, 0)], [stored(1, G1, 0)]);
    expect(sections.map((s) => s.heading)).toEqual(['Hall', '']);
  });
});
