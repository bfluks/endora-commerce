import type { ReactNode } from 'react';
import { DictionaryScreen } from '../components/DictionaryScreen.js';

/**
 * The win reasons (`specs/223-project-value-and-parties/` FR-036;
 * `contracts/admin-surfaces.md` §2, `/projects/settings/win-reasons`): why a
 * Project was completed. The platform ships none; once one is active,
 * completing a Project needs one, from integrations too (FR-038). The route is
 * `projects:configure`.
 */
export function WinReasonsPage(): ReactNode {
  return <DictionaryScreen kind="win-reasons" />;
}

/** The default export the route declaration's dynamic-import factory resolves. */
export default WinReasonsPage;
