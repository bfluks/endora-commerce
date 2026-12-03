import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AdminMe } from '@endora-commerce/admin-kit/lib';
import { renderWithI18n } from '../../helpers/render-with-i18n';
import { adminSession, withSession } from '../../helpers/render-with-session';
import { shippedCoreBundle } from '../../helpers/core-bundle';

/**
 * `specs/193-product-visibility-rules/` T129 (FR-102, US5-11, D9, D11) — "New API key" for an
 * administrator whose product visibility is restricted.
 *
 * The server refuses such an administrator the create (FR-098), so the screen does not offer it:
 * the action is `aria-disabled`, stays in the tab order, does not navigate, and is described by
 * FR-100's sentence — the same `core` key the refusal is worded from, so tooltip and answer are one
 * sentence. Listing and revoking keys are unchanged. With the flag absent (unrestricted, or the
 * module absent or off) the action is a link to the form, as today.
 *
 * **Stale screen** (product-owner clarification, FR-102): a screen opened before the role was
 * mapped still offers the create; the server's `403` with `details.reason =
 * 'product_visibility_restricted'` is then shown as its own sentence, not as a generic permission
 * text. The create page already rendered `error.message`, so that case is a regression pin.
 */

const getSpy = vi.fn();
const postSpy = vi.fn();
const deleteSpy = vi.fn();

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>(
    '@endora-commerce/admin-kit/lib',
  );
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: (...args: unknown[]) => postSpy(...args),
      delete: (...args: unknown[]) => deleteSpy(...args),
    },
  };
});

const { contributions } = await import('@endora-commerce/mod-api-keys/admin');
const ApiKeysPage = (await contributions.routes![0]!.component()).default as () => ReactNode;
const ApiKeyCreatePage = (await contributions.routes![1]!.component()).default as () => ReactNode;

const EN = shippedCoreBundle('en');
const PL = shippedCoreBundle('pl');

/** FR-100's API-key sentence, verbatim (P1). */
const SENTENCE_EN =
  'Your role has limited product visibility, so it cannot create API keys. Ask an administrator with full product visibility.';
const SENTENCE_PL =
  'Twoja rola ma ograniczoną widoczność produktów, więc nie może tworzyć kluczy API. Poproś administratora z pełną widocznością produktów.';

const KEY = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  name: 'PIM sync',
  lastFour: 'ab12',
  scopes: ['catalog:write'],
  status: 'active',
  lastUsedAt: null,
  revokedAt: null,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  organizationId: null,
  salesChannelId: null,
  customerAccountId: null,
  expiresAt: null,
};

function session(restricted: boolean): AdminMe {
  const me = adminSession({ permissions: ['integrations:manage'] });
  return restricted ? { ...me, productVisibilityRestricted: true } : me;
}

function renderAt(
  path: '/api-keys' | '/api-keys/new',
  options: { restricted: boolean; language?: 'en' | 'pl' },
): void {
  const language = options.language ?? 'en';
  renderWithI18n(
    withSession(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/api-keys" element={<ApiKeysPage />} />
          <Route path="/api-keys/new" element={<ApiKeyCreatePage />} />
        </Routes>
      </MemoryRouter>,
      { session: session(options.restricted) },
    ),
    language === 'en' ? EN : PL,
    { language },
  );
}

const t = (key: string, bundle = EN): string => bundle.core![key]!;

beforeEach(() => {
  getSpy.mockReset();
  postSpy.mockReset();
  deleteSpy.mockReset();
  getSpy.mockImplementation((path: string) => {
    if (path === '/api/v1/admin/api-keys') return Promise.resolve({ data: [KEY] });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
});

async function tabTo(element: HTMLElement): Promise<void> {
  for (let i = 0; i < 20 && document.activeElement !== element; i += 1) await userEvent.tab();
}

describe('ApiKeysPage — restricted administrator (FR-102, US5-11)', () => {
  it('disables "New API key" with FR-100’s sentence, keeps it in the tab order, and does not navigate', async () => {
    renderAt('/api-keys', { restricted: true });
    await screen.findByText(KEY.name);

    expect(screen.queryByRole('link', { name: t('apiKeys.create.action') })).toBeNull();
    const action = screen.getByRole('button', { name: t('apiKeys.create.action') });
    expect(action).toHaveAttribute('aria-disabled', 'true');
    expect(action).not.toBeDisabled();
    expect(action).toHaveAccessibleDescription(SENTENCE_EN);
    // Shown, not only announced: read on hover, on focus and at a glance alike.
    expect(screen.getByText(SENTENCE_EN)).toBeVisible();

    await tabTo(action);
    expect(document.activeElement).toBe(action);
    await userEvent.keyboard('{Enter}');
    await userEvent.click(action);
    expect(screen.queryByText(t('apiKeys.create.title'))).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: t('apiKeys.page.title') })).toBeInTheDocument();
  });

  it('names no category', async () => {
    renderAt('/api-keys', { restricted: true });
    await screen.findByText(KEY.name);
    const action = screen.getByRole('button', { name: t('apiKeys.create.action') });
    expect(action.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(action.getAttribute('aria-describedby')!)!.textContent).toBe(SENTENCE_EN);
  });

  it('says it in Polish for a Polish operator', async () => {
    renderAt('/api-keys', { restricted: true, language: 'pl' });
    await screen.findByText(KEY.name);
    const action = screen.getByRole('button', { name: t('apiKeys.create.action', PL) });
    expect(action).toHaveAttribute('aria-disabled', 'true');
    expect(action).toHaveAccessibleDescription(SENTENCE_PL);
  });

  it('keeps the list and revoke as they are', async () => {
    deleteSpy.mockResolvedValue(undefined);
    renderAt('/api-keys', { restricted: true });
    await screen.findByText(KEY.name);
    await userEvent.click(screen.getByRole('button', { name: /PIM sync/ }));
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: t('apiKeys.action.revoke') }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: t('apiKeys.action.revoke') }));
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith(`/api/v1/admin/api-keys/${KEY.id}`));
  });

  it('offers no create in the empty list either, and says why once, beside the header action', async () => {
    getSpy.mockImplementation(() => Promise.resolve({ data: [] }));
    renderAt('/api-keys', { restricted: true });
    await screen.findByText(t('apiKeys.empty'));
    expect(screen.queryByRole('link', { name: t('apiKeys.create.action') })).toBeNull();
    expect(screen.getAllByRole('button', { name: t('apiKeys.create.action') })).toHaveLength(1);
    expect(screen.getAllByText(SENTENCE_EN)).toHaveLength(1);
  });
});

describe('ApiKeysPage — unrestricted, or the module absent or off (FR-102)', () => {
  it('links "New API key" to the form, with no sentence, as today', async () => {
    renderAt('/api-keys', { restricted: false });
    await screen.findByText(KEY.name);
    const link = screen.getByRole('link', { name: t('apiKeys.create.action') });
    expect(link).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByText(SENTENCE_EN)).toBeNull();
    await userEvent.click(link);
    expect(await screen.findByText(t('apiKeys.create.title'))).toBeInTheDocument();
  });
});

describe('ApiKeyCreatePage — opened by URL (FR-102)', () => {
  async function fillForm(): Promise<void> {
    await userEvent.type(screen.getByLabelText(new RegExp(t('apiKeys.create.nameLabel'))), 'Feed');
    await userEvent.click(screen.getByRole('checkbox', { name: /catalog:read/ }));
  }

  it('restricted: says why above the form and the submit is aria-disabled, described by it, and sends nothing', async () => {
    renderAt('/api-keys/new', { restricted: true });
    await screen.findByText(t('apiKeys.create.title'));
    expect(screen.getByText(SENTENCE_EN)).toBeVisible();

    await fillForm();
    const submit = screen.getByRole('button', { name: t('apiKeys.create.submit') });
    expect(submit).toHaveAttribute('aria-disabled', 'true');
    expect(submit).not.toBeDisabled();
    expect(submit).toHaveAccessibleDescription(SENTENCE_EN);

    await userEvent.click(submit);
    // Enter in a field submits the form too.
    await userEvent.type(screen.getByLabelText(new RegExp(t('apiKeys.create.nameLabel'))), '{Enter}');
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('unrestricted: the submit is live and creates, with no sentence', async () => {
    postSpy.mockResolvedValue({ data: { bearerToken: 'tok_1', apiKey: KEY } });
    renderAt('/api-keys/new', { restricted: false });
    await screen.findByText(t('apiKeys.create.title'));
    expect(screen.queryByText(SENTENCE_EN)).toBeNull();
    await fillForm();
    const submit = screen.getByRole('button', { name: t('apiKeys.create.submit') });
    expect(submit).not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(submit);
    await waitFor(() => expect(postSpy).toHaveBeenCalledTimes(1));
  });

  it('stale screen: the refusal’s own sentence is shown, not a generic permission text (regression pin)', async () => {
    const { ApiError } = await import('@endora-commerce/admin-kit/lib');
    postSpy.mockRejectedValue(
      new ApiError(403, {
        error: {
          code: 'FORBIDDEN',
          message: SENTENCE_EN,
          details: { reason: 'product_visibility_restricted', code: 'product_visibility_restricted_api_key_create' },
        },
      }),
    );
    renderAt('/api-keys/new', { restricted: false });
    await screen.findByText(t('apiKeys.create.title'));
    await fillForm();
    await userEvent.click(screen.getByRole('button', { name: t('apiKeys.create.submit') }));
    expect(await screen.findByText(SENTENCE_EN)).toBeVisible();
    expect(screen.queryByText(t('apiKeys.error.create'))).toBeNull();
  });
});
