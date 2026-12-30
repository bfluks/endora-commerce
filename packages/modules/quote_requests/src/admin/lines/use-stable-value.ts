import { useRef } from 'react';

/**
 * Issue #3700 (contracts/admin-ui.md §2a) — `value`, or the value this hook returned last while the
 * two are `equal`: a value derived afresh on every keystroke (a line's position, the groups holding a
 * line) keeps its identity while it says the same, so the line editor's memoised rows that read it
 * are not drawn again.
 */
export function useStableValue<T>(value: T, equal: (a: T, b: T) => boolean): T {
  const held = useRef<{ value: T } | null>(null);
  if (held.current === null || (held.current.value !== value && !equal(held.current.value, value))) {
    held.current = { value };
  }
  return held.current.value;
}

/** Two maps with the same entries (values compared by identity). */
export function sameEntries<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value || !b.has(key)) return false;
  return true;
}

/** Two sets with the same members. */
export function sameMembers<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const member of a) if (!b.has(member)) return false;
  return true;
}
