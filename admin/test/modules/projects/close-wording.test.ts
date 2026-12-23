import { describe, expect, it } from 'vitest';
import en from '../../../../packages/modules/projects/i18n/en.json';
import pl from '../../../../packages/modules/projects/i18n/pl.json';

/**
 * `specs/223-project-value-and-parties/` FR-038, FR-042 — the words of the closing window.
 * The completed outcome has one Polish name everywhere it is offered or explained,
 * *zrealizowany*, as the Stage bar's button and the state call it; English stays *completed*.
 * A percentage is written as the rest of the admin writes it, without a space, so it never
 * wraps between the number and the sign on a narrow screen.
 */
const bundles = { en: en as Record<string, string>, pl: pl as Record<string, string> };

const COMPLETED_KEYS = [
  'stageBar.complete',
  'close.titleCompleted',
  'close.bodyCompleted',
  'close.confirmCompleted',
  'close.winReasonsError',
  'close.winReasonNowRequired',
  'errors.PROJECT_WIN_REASON_REQUIRED',
  'winReasons.empty.description',
  'winReasons.archivedNote',
  'actions.openProjectWinReasons.description',
  'actions.openProjectWinReasons.keywords',
];

describe('projects — the words for closing a project', () => {
  it.each(COMPLETED_KEYS)('Polish %s names the outcome zrealizowany, never zakończony', (key) => {
    const text = bundles.pl[key];
    expect(text, key).toBeTruthy();
    expect(text).toMatch(/zrealizowan/i);
    expect(text).not.toMatch(/zakończ/i);
  });

  it.each(COMPLETED_KEYS)('English %s keeps completed', (key) => {
    expect(bundles.en[key], key).toMatch(/complet/i);
  });

  it.each(['en', 'pl'] as const)('%s writes a percentage without a space before the sign', (language) => {
    for (const [key, text] of Object.entries(bundles[language])) expect(text, key).not.toMatch(/\d %/);
  });
});
