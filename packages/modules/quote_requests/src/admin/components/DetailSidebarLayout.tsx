import type { ReactNode } from 'react';
import { cn } from '@endora-commerce/admin-kit/lib';

/**
 * From which width the detail sidebar stands beside the tabs (spec 208, contracts/admin-ui.md §2a):
 * on *Modify* from `2xl` (1536 px) only, below which it left the line table too narrow for a line's
 * product, quantity and agreed price; on every other tab from `xl` (1280 px). `tabs` and `sidebar`
 * are the classes the screen puts on the two children.
 */
export const SIDEBAR_BESIDE = {
  xl: { grid: 'xl:grid-cols-[minmax(0,1fr)_20rem]', tabs: 'xl:col-start-1', sidebar: 'xl:col-start-2 xl:row-start-1' },
  '2xl': { grid: '2xl:grid-cols-[minmax(0,1fr)_20rem]', tabs: '2xl:col-start-1', sidebar: '2xl:col-start-2 2xl:row-start-1' },
} as const;

/**
 * The tabs alone, or the tabs and a sidebar beside them (issue #1452, UX audit
 * DS-20) — the grid of the quote request detail screen. In DOM order the
 * sidebar follows the tabs, so the main content comes first on a narrow screen.
 *
 * **One element tree with and without a sidebar, and on every tab** (issue #943,
 * spec 208). The sidebar is drawn once a contributor fills it, which can be after
 * the screen has mounted. This used to return its children bare while there was
 * no sidebar and wrap them in the grid once one appeared — a different parent,
 * so React unmounted the tabs and mounted them again, and the Modify form inside
 * them sent every request it makes on opening a second time. The wrapper is now
 * always there; without a sidebar it carries no class, so the screen is the single
 * column it was. A tab change only changes its classes (`besideFrom`), so the
 * sidebar keeps its state and the focus stays on the tab.
 */
export function DetailSidebarLayout({
  besideFrom = 'xl',
  sidebar,
  children,
}: {
  /** From which width the sidebar stands beside the tabs; `xl` when not named. */
  besideFrom?: keyof typeof SIDEBAR_BESIDE;
  sidebar: ReactNode;
  children: ReactNode;
}): ReactNode {
  return (
    <div className={sidebar === null ? undefined : cn('grid items-start gap-x-6', SIDEBAR_BESIDE[besideFrom].grid)}>
      {children}
      {sidebar}
    </div>
  );
}
