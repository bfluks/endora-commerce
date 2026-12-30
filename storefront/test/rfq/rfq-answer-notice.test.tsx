// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RfqDetail } from '../../lib/api/rfq';
import { tForLocale } from '../../lib/i18n/messages';

/**
 * `specs/225-quote-decline-reasons/` — the notice an answer leaves on its quote, rendered in a browser
 * root as the router keeps it across the redirect each answer ends in: shown, focused, and forgotten
 * with the request `ForgetFlash` makes, once for every answer.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RFQ_ID = '11111111-2222-4333-8444-555555555555';
const REJECTED = tForLocale('en-US')('account.quoteRequest.answered.rejected');

const detail: RfqDetail = {
  id: RFQ_ID,
  businessId: 'RFQ-0007',
  organizationId: 'org-1',
  customerAccountId: 'acc-1',
  status: 'Approved',
  awaitingCustomerRevisionAcceptance: false,
  currentRevisionNumber: 1,
  lastCustomerSeenRevisionNumber: 1,
  headerNote: null,
  cancellationReason: null,
  items: [
    {
      id: 'l1',
      productId: 'p1',
      productName: 'Widget',
      productSlug: 'widget',
      variantId: null,
      variantLabel: null,
      quantity: 2,
      desiredUnitPrice: 10.5,
      agreedUnitPrice: 9.25,
      lineNote: null,
      lineCurrency: 'EUR',
      discountPercent: null,
    },
  ],
  events: [
    {
      id: 'e1',
      eventType: 'shared',
      actorCustomerAccountId: null,
      actorRoleLabel: 'Platform administrator',
      payload: {},
      revisionId: null,
      createdAt: '2026-10-02T10:00:00.000Z',
    },
  ],
  comparisonAgainstLastSeen: null,
  submittedAt: '2026-10-01T10:00:00.000Z',
  approvedAt: '2026-10-02T10:00:00.000Z',
  canceledAt: null,
  completedAt: null,
  expiredAt: null,
  expiresAt: null,
  convertedOrderId: null,
  taxRate: 0,
  currency: 'EUR',
  salesChannelName: null,
  parties: {
    branch: { organizationId: 'org-1', name: 'Branch North Ltd', taxId: null, address: null, deleted: false },
    payer: null,
    contact: { customerAccountId: 'acc-1', name: 'Anna Nowak', email: 'anna@example.test', organizationId: 'org-1', role: 'branch', status: 'active' },
  },
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-02T10:00:00.000Z',
  version: 3,
};

const flash = vi.hoisted(() => ({ shown: null as string | null }));
vi.mock('../../lib/session', () => ({ getSessionCookie: async () => 'session-cookie', readQuoteAnswerFlash: async () => flash.shown }));
vi.mock('../../lib/server-context', () => ({
  getServerContext: async () => ({ locale: 'en-US', ctx: { locale: 'en-US' } }),
}));
vi.mock('../../lib/actions/cart', () => ({
  getCommerceViewerAction: async () => ({ abilities: { editCart: true, requestQuote: true }, organizationId: 'org-1' }),
}));
vi.mock('../../lib/api/rfq', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api/rfq')>('../../lib/api/rfq');
  return { ...actual, getRfqById: async () => detail, listDeclineReasons: async () => [] };
});
vi.mock('../../lib/api/sales-channel', () => ({ getSalesChannelAccess: vi.fn() }));
vi.mock('../../lib/quote-requests/convert-action', () => ({ convertQuoteToOrder: vi.fn() }));
vi.mock('../../components/rfq/RfqDetailActions', () => ({ RfqDetailActions: (): null => null }));

const { default: Page } = await import('../../app/(account)/quote-requests/[id]/page');

const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** The page as the router renders it after an answer's redirect, into the same root. */
async function answer(outcome: 'rejected' | 'change-requested' | null): Promise<void> {
  flash.shown = outcome;
  const element = (await Page({ params: Promise.resolve({ id: RFQ_ID }), searchParams: Promise.resolve({}) })) as ReactElement;
  await act(async () => root.render(element));
}

const forgets = (): number => fetchMock.mock.calls.filter(([url]) => url === '/api/flash?name=quote-answer').length;
const notice = (): HTMLElement | null => host.querySelector('#rfq-answer-notice');

describe('the notice of an answer (specs/225-quote-decline-reasons)', () => {
  it('is focused and forgotten once it is shown', async () => {
    await answer('rejected');
    expect(notice()?.textContent).toBe(REJECTED);
    expect(document.activeElement).toBe(notice());
    expect(forgets()).toBe(1);
  });

  it('a second answer on the same page is focused and forgotten too', async () => {
    await answer('change-requested');
    (document.activeElement as HTMLElement | null)?.blur();
    await answer('rejected');
    expect(notice()?.textContent).toBe(REJECTED);
    expect(document.activeElement).toBe(notice());
    expect(forgets()).toBe(2);
  });

  it('asks nothing when there is no notice', async () => {
    await answer(null);
    expect(notice()).toBeNull();
    expect(forgets()).toBe(0);
  });
});
