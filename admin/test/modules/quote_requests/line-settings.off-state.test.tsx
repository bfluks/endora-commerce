import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { SettingDto, SettingGroupDto } from '@endora-commerce/contracts';
import { passthroughBundle, renderWithI18n } from '../../helpers/render-with-i18n';
import { adminSession, modulePresence, withSession } from '../../helpers/render-with-session';
import { MODULE_ADMIN_CONTRIBUTIONS } from '../../../src/modules.generated.js';
import { manifest, QUOTE_REQUESTS_SETTING_CODES } from '../../../../packages/modules/quote_requests/src/manifest';

/**
 * `specs/208-quote-line-editing/` T046 (FR-031; Principle XVII) — the two quote line settings on the
 * generic Settings screen, with `quote_requests` switched off and on again.
 *
 * Off is not uninstall (feature 073): the server lists a switched-off module's settings classified
 * `editable: false`, with their stored values, and refuses writes to them
 * (`backend/test/integration/quote_requests/off-state.test.ts`). This file owns the screen half:
 * while off, both rows still show their stored choice and offer nothing that changes it — the
 * catalogue's attribute picker (the real `settings.setting.input` contribution) renders read-only —
 * and once on again the picker is editable. The on-state is seen first, so the off-state's absence
 * of controls is not an empty render.
 */

const ATTRIBUTES = [
  { key: 'finish', label: { 'en-US': 'Finish' }, labelDefault: 'Finish', valueType: 'string', displayAsSlider: false },
  { key: 'material', label: { 'en-US': 'Material' }, labelDefault: 'Material', valueType: 'string', displayAsSlider: false },
  { key: 'kind', label: { 'en-US': 'Kind' }, labelDefault: 'Kind', valueType: 'select', displayAsSlider: false },
];

const STORED: Record<string, unknown> = {
  [QUOTE_REQUESTS_SETTING_CODES.LINE_ATTRIBUTE_COLUMNS]: ['material', 'finish'],
  [QUOTE_REQUESTS_SETTING_CODES.KIND_ATTRIBUTE]: 'kind',
};

/** The two settings as the server lists them, built from the module's own manifest entries. */
function settings(editable: boolean): SettingDto[] {
  return (manifest.settings?.settings ?? [])
    .filter((entry) => entry.code in STORED)
    .map(
      (entry, i) =>
        ({
          id: `00000000-0000-4000-8000-00000000020${i}`,
          code: entry.code,
          name: entry.name,
          description: entry.description ?? null,
          valueType: entry.valueType,
          ownerModule: 'quote_requests',
          salesChannelCodes: [],
          defaultValue: entry.defaultValue,
          globalValue: STORED[entry.code],
          valuesByChannel: [],
          version: '2026-12-22T00:00:00.000Z',
          editable,
          referenceSource: entry.referenceSource ?? null,
          referenceFilter: entry.referenceFilter ?? null,
        }) as SettingDto,
    );
}

let editable = true;
const listSpy = vi.fn(async () => ({
  groups: [
    {
      id: '00000000-0000-4000-8000-000000000210',
      code: 'quote_requests',
      name: 'Quote requests',
      ownerModule: 'quote_requests',
      isSystemProtected: false,
      salesChannelCodes: [],
      settings: settings(editable),
    },
  ] as SettingGroupDto[],
}));

vi.mock('../../../../packages/modules/settings/src/admin/api/settings-client', () => ({
  settingsClient: {
    list: () => listSpy(),
    setValue: vi.fn(),
    getByCode: vi.fn(),
    resetValues: vi.fn(),
  },
}));

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>('@endora-commerce/admin-kit/lib');
  return {
    ...actual,
    apiClient: {
      ...actual.apiClient,
      get: vi.fn(async (url: string) => (url === '/api/v1/admin/catalog/attributes' ? { data: ATTRIBUTES } : { items: [] })),
    },
  };
});

const { SettingsPage } = await import('../../../../packages/modules/settings/src/admin/pages/SettingsPage');

const bundle = {
  ...passthroughBundle('settings', ['page.title', 'search.placeholder', 'state.loading', 'actions.saveChanges']),
  ...passthroughBundle('catalog', ['settingsAttributeInput.chosen', 'settingsAttributeInput.search']),
};

function renderSettings(quoteRequestsOn: boolean): void {
  renderWithI18n(
    withSession(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
      {
        session: adminSession({ permissions: ['*'] }),
        presence: modulePresence({
          present: ['settings', 'catalog', ...(quoteRequestsOn ? ['quote_requests'] : [])],
          absent: quoteRequestsOn ? [] : ['quote_requests'],
        }),
        contributions: MODULE_ADMIN_CONTRIBUTIONS,
      },
    ),
    bundle,
  );
}

const group = (): HTMLElement => {
  const element = document.getElementById('settings-group-quote_requests');
  if (!element) throw new Error('no quote_requests settings group');
  return element;
};

/** The attribute names each row shows as chosen, once the picker has loaded them. */
async function chosenNames(): Promise<string[][]> {
  return waitFor(() => {
    const lists = within(group()).getAllByRole('list', { name: 'settingsAttributeInput.chosen' });
    const names = lists.map((list) =>
      within(list)
        .getAllByRole('listitem')
        .map((item) => /^(Finish|Material|Kind)/.exec(item.textContent ?? '')?.[1] ?? ''),
    );
    expect(names).toHaveLength(2);
    expect(names.flat().every((name) => name !== '')).toBe(true);
    return names;
  });
}

const STORED_NAMES = [['Material', 'Finish'], ['Kind']];

/** The picker's own controls in the group: search, remove, move, clear. */
const pickerControls = (): number =>
  group().querySelectorAll('input, textarea, select').length +
  within(group())
    .queryAllByRole('button')
    .filter((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').includes('settingsAttributeInput')).length;

afterEach(() => {
  editable = true;
});

describe('208 — the quote line settings while quote_requests is off, and after', () => {
  it('on: both rows offer the attribute picker over their stored choice', async () => {
    renderSettings(true);
    const names = await chosenNames();
    expect(names).toEqual(expect.arrayContaining(STORED_NAMES));
    expect(pickerControls()).toBeGreaterThan(1);
  });

  it('off: both rows keep their stored choice and offer nothing that changes it; on again restores the picker', async () => {
    editable = false;
    renderSettings(false);
    const names = await chosenNames();
    expect(names).toEqual(expect.arrayContaining(STORED_NAMES));
    expect(pickerControls()).toBe(0);
    expect(screen.queryByRole('button', { name: 'actions.saveChanges' })).toBeNull();

    cleanup();
    editable = true;
    renderSettings(true);
    await chosenNames();
    expect(pickerControls()).toBeGreaterThan(1);
  });
});
