import {
  arrangeLineGroups,
  interleaveSeparators,
  SEPARATOR_TITLE_MAX,
  type ArrangeableLine,
  type InterleavedRow,
  type LineGroup,
  type PlaceableSeparator,
  type QuoteRequestSeparator,
  type SeparatorInput,
} from '@endora-commerce/contracts';

/**
 * `specs/208-quote-line-editing/` (FR-020 – FR-022; contracts/admin-ui.md §3) — separators among
 * quote lines, pure.
 *
 * - **Editor list.** `LineGroupsEditor` takes one flat list of rows, each with a `key` and a
 *   `groupKey`. Separators join it as {@link SeparatorDraft} rows (`kind: 'separator'`), so drag,
 *   keyboard and *Move to group* move them like lines. {@link placeSeparators} builds that list
 *   from the stored separators, {@link draftToBody} maps it back to the write body, and the draft
 *   operations insert, rename, move and remove one separator.
 * - **Read view.** {@link readViewSections} is the display order of the quote's read table.
 *
 * The placement rule itself (`lineIndex`, `ordinal`, the clamp) is the contracts' `interleaveSeparators`
 * and the server's; nothing here re-decides it.
 */

/** A separator row of the editor's flat list. */
export interface SeparatorDraft {
  readonly kind: 'separator';
  /** Unique in the list. A stored separator's is `sep:<id>`. */
  readonly key: string;
  /** The editor group key; `null` = ungrouped. */
  readonly groupKey: string | null;
  /** The stored separator this row is; absent on a new one. */
  readonly id?: string;
  /** As typed; trimmed only in the body. */
  readonly title: string;
}

/** What a product line of the editor's list must carry. */
export interface EditorLineRef {
  readonly key: string;
  readonly groupKey: string | null;
}

export type EditorRow<L extends EditorLineRef> = L | SeparatorDraft;

export function isSeparatorDraft(row: unknown): row is SeparatorDraft {
  return typeof row === 'object' && row !== null && (row as { kind?: unknown }).kind === 'separator';
}

/** The key of a stored separator's row. */
export function separatorDraftKey(id: string): string {
  return `sep:${id}`;
}

/**
 * The stored separators placed among the editor's product lines (in display order): each before
 * the `lineIndex`-th line of its section, an index at or past the end right after the section's
 * last line, several at one slot by `ordinal`. A separator of a section with no product line is
 * appended at the end of the list, keeping its group. `groupKeyOf` maps a stored group id to the
 * editor's group key (`null` = ungrouped).
 */
export function placeSeparators<L extends EditorLineRef>(
  lines: readonly L[],
  separators: readonly QuoteRequestSeparator[],
  groupKeyOf: (groupId: string | null) => string | null,
): Array<EditorRow<L>> {
  const bySection = new Map<string | null, SeparatorDraft[]>();
  const ordered = separators
    .map((separator, index) => ({ separator, index }))
    .sort((a, b) => a.separator.ordinal - b.separator.ordinal || a.index - b.index);
  const slotOf = new Map<SeparatorDraft, number>();
  for (const { separator } of ordered) {
    const groupKey = groupKeyOf(separator.groupId);
    const draft: SeparatorDraft = {
      kind: 'separator',
      key: separatorDraftKey(separator.id),
      id: separator.id,
      title: separator.title,
      groupKey,
    };
    slotOf.set(draft, separator.lineIndex);
    const bucket = bySection.get(groupKey) ?? [];
    bucket.push(draft);
    bySection.set(groupKey, bucket);
  }
  const lineCount = new Map<string | null, number>();
  for (const line of lines) lineCount.set(line.groupKey, (lineCount.get(line.groupKey) ?? 0) + 1);

  const take = (section: string | null, matches: (slot: number) => boolean): SeparatorDraft[] => {
    const bucket = bySection.get(section) ?? [];
    const taken = bucket.filter((draft) => matches(slotOf.get(draft)!));
    bySection.set(section, bucket.filter((draft) => !taken.includes(draft)));
    return taken;
  };

  const rows: Array<EditorRow<L>> = [];
  const seen = new Map<string | null, number>();
  for (const line of lines) {
    const index = seen.get(line.groupKey) ?? 0;
    rows.push(...take(line.groupKey, (slot) => slot <= index));
    rows.push(line);
    seen.set(line.groupKey, index + 1);
    if (index + 1 === lineCount.get(line.groupKey)) rows.push(...take(line.groupKey, () => true));
  }
  for (const bucket of bySection.values()) rows.push(...bucket);
  return rows;
}

export interface DraftToBodyOptions<L extends EditorLineRef = EditorLineRef> {
  /**
   * The editor's group keys. A row naming another key reads as ungrouped, as the editor shows it.
   * Absent, every key is taken as it is.
   */
  readonly groupKeys?: readonly string[];
  /**
   * Whether a product line is sent. A screen that drops lines before saving (a blank line with no
   * product picked) must say so here: a line left out is neither in `lines` nor counted in any
   * separator's `lineIndex`, which counts the **sent** lines, so the server reads it against the
   * body it actually received. Absent, every product line is sent.
   */
  readonly sends?: (line: L) => boolean;
}

/**
 * The write body of an editor list: its sent product lines in order, and each separator as
 * `{ id?, title, groupKey, lineIndex }`, `lineIndex` being the number of sent product lines before
 * it in its own section (see {@link DraftToBodyOptions.sends}). Filter lines out through `sends`,
 * never from the returned `lines`: that would leave every later `lineIndex` past its line. Titles are trimmed; their validity is the caller's ({@link separatorTitleError})
 * and the server's.
 */
export function draftToBody<L extends EditorLineRef>(
  rows: ReadonlyArray<EditorRow<L>>,
  options: DraftToBodyOptions<L> = {},
): { lines: L[]; separators: SeparatorInput[] } {
  const known = options.groupKeys ? new Set(options.groupKeys) : null;
  const sectionOf = (groupKey: string | null): string | null =>
    groupKey !== null && known !== null && !known.has(groupKey) ? null : groupKey;
  const counts = new Map<string | null, number>();
  const lines: L[] = [];
  const separators: SeparatorInput[] = [];
  for (const row of rows) {
    const section = sectionOf(row.groupKey);
    if (isSeparatorDraft(row)) {
      separators.push({
        ...(row.id !== undefined ? { id: row.id } : {}),
        title: row.title.trim(),
        groupKey: section,
        lineIndex: counts.get(section) ?? 0,
      });
    } else if (options.sends === undefined || options.sends(row)) {
      lines.push(section === row.groupKey ? row : { ...row, groupKey: section });
      counts.set(section, (counts.get(section) ?? 0) + 1);
    }
  }
  return { lines, separators };
}

/**
 * A new separator: before the row `beforeKey` names, else after the last row of its section, else
 * (a section with no row) at the end of the list.
 */
export function insertSeparator<L extends EditorLineRef>(
  rows: ReadonlyArray<EditorRow<L>>,
  input: { key: string; groupKey: string | null; title?: string; beforeKey?: string },
): Array<EditorRow<L>> {
  const draft: SeparatorDraft = { kind: 'separator', key: input.key, groupKey: input.groupKey, title: input.title ?? '' };
  const next = [...rows];
  if (input.beforeKey !== undefined) {
    const at = next.findIndex((row) => row.key === input.beforeKey);
    if (at >= 0) {
      next.splice(at, 0, { ...draft, groupKey: next[at]!.groupKey });
      return next;
    }
  }
  let last = -1;
  next.forEach((row, index) => {
    if (row.groupKey === input.groupKey) last = index;
  });
  next.splice(last >= 0 ? last + 1 : next.length, 0, draft);
  return next;
}

export function renameSeparator<L extends EditorLineRef>(
  rows: ReadonlyArray<EditorRow<L>>,
  key: string,
  title: string,
): Array<EditorRow<L>> {
  return rows.map((row) => (isSeparatorDraft(row) && row.key === key ? { ...row, title } : row));
}

/** The separator moved to the end of another section (*Move to group*). */
export function moveSeparator<L extends EditorLineRef>(
  rows: ReadonlyArray<EditorRow<L>>,
  key: string,
  groupKey: string | null,
): Array<EditorRow<L>> {
  const row = rows.find((candidate) => isSeparatorDraft(candidate) && candidate.key === key);
  if (!row || !isSeparatorDraft(row)) return [...rows];
  const rest = rows.filter((candidate) => candidate !== row);
  return insertSeparator(rest, { key: row.key, groupKey, title: row.title }).map((candidate) =>
    candidate.key === row.key && isSeparatorDraft(candidate) && row.id !== undefined ? { ...candidate, id: row.id } : candidate,
  );
}

/** The title rule of `separatorInputSchema`: 1–120 characters after trimming. */
export function separatorTitleError(title: string): 'required' | 'tooLong' | null {
  const trimmed = title.trim();
  if (trimmed.length === 0) return 'required';
  if (trimmed.length > SEPARATOR_TITLE_MAX) return 'tooLong';
  return null;
}

/** A section of the read view. */
export interface ReadViewSection<T, S> {
  /** The group's id, `'ungrouped'`, or `'all'` for the one section of an ungrouped quote. */
  readonly key: string;
  /** The group's name; `''` for the ungrouped lines of a grouped quote; `null` = no heading. */
  readonly heading: string | null;
  /** The section's product lines. */
  readonly lines: readonly T[];
  /** Lines and separators in display order. */
  readonly rows: readonly InterleavedRow<T, S>[];
  /**
   * The section holds separators and no product line: the customer's offer and the PDF hide it
   * (FR-023 as amended), the admin still shows it.
   */
  readonly emptyOfLines: boolean;
}

/**
 * The read view's sections: as the lines are grouped (feature 159: no heading while no group shows),
 * with the separators interleaved. An empty group is shown only when it holds a separator.
 */
export function readViewSections<T extends ArrangeableLine, S extends PlaceableSeparator>(
  groups: readonly LineGroup[],
  lines: readonly T[],
  separators: readonly S[],
): ReadViewSection<T, S>[] {
  const sections = interleaveSeparators(arrangeLineGroups(groups, lines, { includeEmptyGroups: true }), separators).filter(
    (section) => section.rows.length > 0,
  );
  const grouped = sections.some((section) => section.kind === 'group');
  return sections.map((section) => ({
    key: grouped ? (section.group?.id ?? 'ungrouped') : 'all',
    heading: grouped ? (section.group?.name ?? '') : null,
    lines: section.lines,
    rows: section.rows,
    emptyOfLines: section.lines.length === 0,
  }));
}

/**
 * `rows` in the order of `arranged` (the editor's next state), each taking its group from there;
 * every other field stays `rows`' own. A row the editor does not list keeps its place at the end.
 * Both editors apply `LineGroupsEditor`'s `onChange` through this, inside a functional update, so
 * a field written in the same tick as a move (a price answer) is kept.
 */
export function arrangedLike<TRow extends { key: string; groupKey: string | null }>(
  rows: readonly TRow[],
  arranged: readonly { key: string; groupKey: string | null }[],
): TRow[] {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const placed = new Set<string>();
  const result: TRow[] = [];
  for (const { key, groupKey } of arranged) {
    const row = byKey.get(key);
    if (!row || placed.has(key)) continue;
    placed.add(key);
    result.push(row.groupKey === groupKey ? row : { ...row, groupKey });
  }
  for (const row of rows) if (!placed.has(row.key)) result.push(row);
  return result;
}
