import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useNarrowScreen } from './use-narrow-screen.js';

/**
 * How much wider than `minWidth` a narrow container must grow before it is
 * wide again: more than a scrollbar, which a layout that changes height can
 * add or take away and so move the width back over the line.
 */
const HYSTERESIS_PX = 32;

/**
 * Whether the element `ref` holds is narrower than `minWidth` — a calendar
 * that draws a list of days when **its own** width is too small for a grid,
 * wherever it is placed: a screen, a column, a dashboard's widget
 * (`specs/226-department-tasks/` FR-041). `useNarrowScreen` asks the window
 * instead, which says nothing about a narrow widget on a wide screen.
 *
 * - The width is read **before the first paint**, so a narrow container never
 *   shows the grid for a frame first.
 * - Once narrow it stays narrow until `minWidth` + 32 px, so a width that
 *   wobbles at the line — a scrollbar coming and going — does not flip it.
 * - While the element measures nothing (not laid out yet, or a test's DOM),
 *   the window's width decides, as `useNarrowScreen` does.
 */
export function useNarrowContainer(ref: RefObject<HTMLElement | null>, minWidth: number): boolean {
  const narrowScreen = useNarrowScreen();
  const [measured, setMeasured] = useState<{ width: number; narrow: boolean } | null>(null);
  const minWidthRef = useRef(minWidth);

  useLayoutEffect(() => {
    minWidthRef.current = minWidth;
    // A new line (another view): decided again from the width last read.
    setMeasured((previous) => (previous === null ? null : { width: previous.width, narrow: previous.width < minWidth }));
  }, [minWidth]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const read = (width: number): void =>
      setMeasured((previous) => {
        if (width <= 0) return previous;
        const line = minWidthRef.current + (previous?.narrow ? HYSTERESIS_PX : 0);
        const narrow = width < line;
        return previous !== null && previous.width === width && previous.narrow === narrow ? previous : { width, narrow };
      });
    read(element.getBoundingClientRect().width);
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) read(last.contentRect.width);
    });
    observer.observe(element);
    return (): void => observer.disconnect();
  }, [ref]);

  return measured === null ? narrowScreen : measured.narrow;
}
