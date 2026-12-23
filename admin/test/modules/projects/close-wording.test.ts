import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  // Where the outcome is permitted, refused or counted (second fix round).
  'errors.PROJECT_COMPLETION_NOT_PERMITTED',
  'editor.completionPermitted',
  'history.field.completionPermitted',
  'analytics.summary.description',
  'analytics.summary.completed',
  'analytics.summary.rate',
  'analytics.durations.completed',
  'analytics.managers.title',
  'analytics.managers.description',
  'analytics.managers.col.completed',
  'analytics.managers.empty',
];

/** The Polish page of the module, where the analytics rows name the outcome as the screen does. */
const polishPage = readFileSync(
  resolve(__dirname, '../../../../docs/i18n/pl/docusaurus-plugin-content-docs/current/modules/projects.md'),
  'utf8',
);
const ANALYTICS_ROWS = ['| **Projekty w okresie**', '| **Średni czas trwania**', '| **Kierownicy projektów z największą liczbą'];

describe('projects — the words for closing a project', () => {
  it.each(COMPLETED_KEYS)('Polish %s names the outcome zrealizowany, never zakończony', (key) => {
    const text = bundles.pl[key];
    expect(text, key).toBeTruthy();
    expect(text).toMatch(/zrealizowan/i);
    expect(text).not.toMatch(/zakończ/i);
  });

  it.each(ANALYTICS_ROWS)('the Polish page row %s names the outcome zrealizowany, never zakończony', (start) => {
    const row = polishPage.split('\n').find((line) => line.startsWith(start));
    expect(row, start).toBeTruthy();
    expect(row).toMatch(/zrealizowan/i);
    expect(row).not.toMatch(/zakończ/i);
  });

  it('the Polish page never says a project may be ended (zakończyć) from a stage', () => {
    expect(polishPage).not.toMatch(/można\s+zakończyć/);
  });

  it.each(COMPLETED_KEYS)('English %s keeps completed', (key) => {
    expect(bundles.en[key], key).toMatch(/complet/i);
  });

  it.each(['en', 'pl'] as const)('%s writes a percentage without a space before the sign', (language) => {
    for (const [key, text] of Object.entries(bundles[language])) expect(text, key).not.toMatch(/\d %/);
  });
});
