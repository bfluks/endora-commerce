import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifest } from '@endora-commerce/mod-projects';
import { describe, expect, it } from 'vitest';

/**
 * `specs/223-project-value-and-parties/` T082 — `projects.automatic_values` is registered hidden
 * until the release that lets a value entered by hand override the computed one. While it is,
 * a changeset that names it must say only what the release gives: the setting is not offered,
 * and is offered from that later release. Texts that tell an operator to turn it on, or describe
 * the admin screens "once it is on", describe something no deployment of this release can reach.
 */

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const changesetDir = join(repoRoot, '.changeset');

const automaticValues = manifest.settings?.settings.find((setting) => setting.code === 'projects.automatic_values');

/** Wording that offers the setting to an operator as if it could be switched on. */
const OFFERING = [
  /once the setting is on/iu,
  /\bwith it on\b/iu,
  /an operator (?:can|may) turn/iu,
  /\bturns? (?:this|it) on\b/iu,
];

function changesetsNamingTheSetting(): Array<{ file: string; text: string }> {
  return readdirSync(changesetDir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => ({ file, text: readFileSync(join(changesetDir, file), 'utf8') }))
    .filter(({ text }) => text.includes('projects.automatic_values'));
}

describe('changesets of the computed project value while its setting is hidden', () => {
  it('reads the setting from the manifest', () => {
    expect(automaticValues).toBeDefined();
  });

  it.runIf(automaticValues?.hidden === true)('never offer the setting to an operator', () => {
    for (const { file, text } of changesetsNamingTheSetting()) {
      for (const pattern of OFFERING) expect({ file, offers: pattern.test(text) }).toEqual({ file, offers: false });
    }
  });

  it.runIf(automaticValues?.hidden === true)('say that the setting is offered from the release of the value entered by hand', () => {
    for (const { file, text } of changesetsNamingTheSetting()) {
      expect({ file, saysWhen: /offered from the (?:later )?release that lets a value entered by hand/iu.test(text) }).toEqual({
        file,
        saysWhen: true,
      });
    }
  });
});
