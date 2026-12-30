// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import { tForLocale } from '../../lib/i18n/messages';
import type { RfqRejectInput, RfqRejectRefusal } from '../../components/rfq/RfqRejectDialog';
import type { RfqChangeRequestInput, RfqChangeRequestRefusal } from '../../components/rfq/RfqChangeRequestDialog';

/**
 * `specs/225-quote-decline-reasons/` T033 (FR-010, FR-011, FR-030) — what the decline window and the
 * change-request window send, and what they keep when nothing is sent or the server refuses.
 *
 * jsdom does not implement `showModal()`; the stub does the part `ModalDialog` relies on.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { RfqRejectDialog } = await import('../../components/rfq/RfqRejectDialog');
const { RfqChangeRequestDialog } = await import('../../components/rfq/RfqChangeRequestDialog');

/** The elements brought into view, in order (jsdom scrolls nothing). */
const scrolled: Element[] = [];

beforeAll(() => {
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
  const proto = HTMLDialogElement.prototype as unknown as { showModal: () => void; close: () => void };
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const RFQ_ID = '11111111-2222-4333-8444-555555555555';
const t = tForLocale('en-US');
const PRICE = { code: 'price_too_high', name: 'Price too high' };
const DELIVERY = { code: 'delivery_time', name: 'Delivery time' };
const ADDED = { code: 'payment_terms', name: 'Payment terms' };

let host: HTMLElement | null = null;
let root: Root | null = null;
afterEach(() => {
  scrolled.length = 0;
  act(() => root?.unmount());
  host?.remove();
  host = root = null;
});

function mount(node: ReactNode): HTMLElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

async function click(el: Element | null): Promise<void> {
  await act(async () => {
    (el as HTMLElement).click();
  });
}

async function type(field: HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const dialogOpen = (el: HTMLElement): boolean => el.querySelector('dialog')!.hasAttribute('open');
const radios = (el: HTMLElement): HTMLInputElement[] => [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
const comment = (el: HTMLElement): HTMLTextAreaElement => el.querySelector('textarea')!;
const describedText = (el: HTMLElement, target: Element): string =>
  (target.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => (id ? (el.querySelector(`[id="${id}"]`)?.textContent ?? '') : ''))
    .join(' ');

function rejectDialog(
  options: {
    reasons: Array<{ code: string; name: string }>;
    reload?: () => Promise<Array<{ code: string; name: string }> | null>;
    reject: (input: RfqRejectInput) => Promise<{ refusal: RfqRejectRefusal } | void>;
  },
  revision = 4,
): ReactNode {
  return (
    <RfqRejectDialog
      rfqId={RFQ_ID}
      expectedRevisionNumber={revision}
      locale="en-US"
      reasons={options.reasons}
      loadReasons={options.reload ?? (async () => options.reasons)}
      rejectAction={options.reject}
    />
  );
}

async function openReject(options: Parameters<typeof rejectDialog>[0]): Promise<HTMLElement> {
  const el = mount(rejectDialog(options));
  await click(el.querySelector('button[aria-haspopup="dialog"]'));
  return el;
}

/** The sentence of the window's status region, when it holds one. */
const statusText = (el: HTMLElement): string => el.querySelector('[role="status"]')!.textContent ?? '';

const confirmReject = (el: HTMLElement): Element | null => el.querySelector('[data-testid="reject-confirm"]')!.closest('button');

describe('the decline window (FR-010, FR-011)', () => {
  it('sends nothing without a reason while reasons are offered, says so beside the list and stays open', async () => {
    const reject = vi.fn(async () => undefined);
    const el = await openReject({ reasons: [PRICE, DELIVERY], reject });
    await type(comment(el), 'Too expensive for us');
    await click(confirmReject(el));

    expect(reject).not.toHaveBeenCalled();
    expect(dialogOpen(el)).toBe(true);
    const group = el.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute('aria-invalid')).toBe('true');
    expect(describedText(el, group)).toContain(t('account.quoteRequest.decline.reasonMissing'));
    expect(comment(el).value).toBe('Too expensive for us');
    // On the list the sentence is about, not back on the confirm.
    expect(document.activeElement).toBe(radios(el)[0]);

    await click(radios(el)[1]!);
    await click(confirmReject(el));
    expect(reject).toHaveBeenCalledWith({
      rfqId: RFQ_ID,
      expectedRevisionNumber: 4,
      reasonCode: 'delivery_time',
      comment: 'Too expensive for us',
    });
  });

  it('declines without a reason when the list has none, as before', async () => {
    const reject = vi.fn(async () => undefined);
    const el = await openReject({ reasons: [], reject });
    expect(el.querySelector('[role="radiogroup"]')).toBeNull();
    expect(el.textContent).toContain(t('account.quoteRequest.decline.hintComment'));
    await click(confirmReject(el));
    expect(reject).toHaveBeenCalledWith({ rfqId: RFQ_ID, expectedRevisionNumber: 4, comment: '' });
    expect(dialogOpen(el)).toBe(false);
  });

  it('a required refusal reloads the reasons, offers the new one and keeps the comment', async () => {
    const lists = [[], [ADDED]];
    const reload = vi.fn(async () => lists.shift() ?? [ADDED]);
    const reject = vi.fn(async () => ({ refusal: 'reasonRequired' as const }));
    const el = await openReject({ reasons: [], reload, reject });
    await type(comment(el), 'We found another supplier');
    await click(confirmReject(el));

    expect(reject).toHaveBeenCalledTimes(1);
    expect(dialogOpen(el)).toBe(true);
    expect(radios(el).map((r) => r.value)).toEqual(['payment_terms']);
    expect(comment(el).value).toBe('We found another supplier');
    expect(describedText(el, el.querySelector('[role="radiogroup"]')!)).toContain(
      t('account.quoteRequest.error.RFQ_DECLINE_REASON_REQUIRED'),
    );
  });

  it('an unavailable refusal reloads the reasons, clears the choice and keeps the comment', async () => {
    const lists = [[PRICE, DELIVERY], [DELIVERY]];
    const reload = vi.fn(async () => lists.shift() ?? [DELIVERY]);
    const reject = vi.fn<(input: RfqRejectInput) => Promise<{ refusal: RfqRejectRefusal } | void>>(async () => ({
      refusal: 'reasonUnavailable',
    }));
    const el = await openReject({ reasons: [PRICE, DELIVERY], reload, reject });
    await type(comment(el), 'Lead time');
    await click(radios(el)[0]!);
    await click(confirmReject(el));

    expect(dialogOpen(el)).toBe(true);
    expect(radios(el).map((r) => r.value)).toEqual(['delivery_time']);
    expect(radios(el).some((r) => r.checked)).toBe(false);
    expect(comment(el).value).toBe('Lead time');
    expect(describedText(el, el.querySelector('[role="radiogroup"]')!)).toContain(
      t('account.quoteRequest.error.RFQ_DECLINE_REASON_UNAVAILABLE'),
    );

    reject.mockResolvedValueOnce(undefined);
    await click(radios(el)[0]!);
    await click(confirmReject(el));
    expect(reject).toHaveBeenLastCalledWith({
      rfqId: RFQ_ID,
      expectedRevisionNumber: 4,
      reasonCode: 'delivery_time',
      comment: 'Lead time',
    });
  });
});

describe('the decline window when the list or the request fails', () => {
  it('a refusal whose reload fails says the list could not be read, not that it was updated', async () => {
    const lists: Array<Array<{ code: string; name: string }> | null> = [[PRICE], null];
    const reload = vi.fn(async () => lists.shift() ?? null);
    const reject = vi.fn(async () => ({ refusal: 'reasonUnavailable' as const }));
    const el = await openReject({ reasons: [PRICE], reload, reject });
    await type(comment(el), 'Lead time');
    await click(radios(el)[0]!);
    await click(confirmReject(el));

    expect(dialogOpen(el)).toBe(true);
    expect(statusText(el)).toBe(t('account.quoteRequest.decline.reasonsUnreadable'));
    expect(el.textContent).not.toContain(t('account.quoteRequest.error.RFQ_DECLINE_REASON_UNAVAILABLE'));
    expect(comment(el).value).toBe('Lead time');
    expect(document.activeElement).toBe(confirmReject(el));
  });

  it('when the last reason was archived it says so, and the decline goes without one', async () => {
    const lists = [[PRICE], []];
    const reload = vi.fn(async () => lists.shift() ?? []);
    const reject = vi.fn<(input: RfqRejectInput) => Promise<{ refusal: RfqRejectRefusal } | void>>(async () => ({
      refusal: 'reasonUnavailable',
    }));
    const el = await openReject({ reasons: [PRICE], reload, reject });
    await type(comment(el), 'Lead time');
    await click(radios(el)[0]!);
    await click(confirmReject(el));

    expect(el.querySelector('[role="radiogroup"]')).toBeNull();
    expect(statusText(el)).toBe(t('account.quoteRequest.decline.reasonsGone'));
    expect(el.textContent).toContain(t('account.quoteRequest.decline.hintComment'));
    expect(el.textContent).not.toContain(t('account.quoteRequest.decline.hint'));

    reject.mockResolvedValueOnce(undefined);
    await click(confirmReject(el));
    expect(reject).toHaveBeenLastCalledWith({ rfqId: RFQ_ID, expectedRevisionNumber: 4, comment: 'Lead time' });
    expect(dialogOpen(el)).toBe(false);
  });

  it('a call that never answers says the decline failed, keeps the text and logs the error', async () => {
    const lost = new TypeError('Failed to fetch');
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const el = await openReject({ reasons: [PRICE], reject: async () => Promise.reject(lost) });
      await type(comment(el), 'Lead time');
      await click(radios(el)[0]!);
      await click(confirmReject(el));

      expect(dialogOpen(el)).toBe(true);
      expect(statusText(el)).toBe(t('account.quoteRequest.rejectFailed'));
      expect(comment(el).value).toBe('Lead time');
      expect(radios(el)[0]!.checked).toBe(true);
      expect(error).toHaveBeenCalledWith(expect.any(String), lost);
      expect(scrolled).toEqual([el.querySelector('[role="status"] > p')]);
      expect(document.activeElement).toBe(confirmReject(el));
    } finally {
      error.mockRestore();
    }
  });

  it('an ended session says to sign in again and keeps the text', async () => {
    const el = await openReject({ reasons: [], reject: async () => ({ refusal: 'signedOut' }) });
    await type(comment(el), 'Lead time');
    await click(confirmReject(el));
    expect(statusText(el)).toBe(t('account.quoteRequest.signedOut'));
    expect(comment(el).value).toBe('Lead time');
  });

  it('hands the redirect of a decline that went through to the router, not to the window', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const el = await openReject({ reasons: [], reject: async () => redirect(`/quote-requests/${RFQ_ID}`) });
      // Rethrown for the router, which this harness lacks: `act` hands it on, and the root is gone.
      await expect(click(confirmReject(el))).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
      expect(error).not.toHaveBeenCalledWith('[quote-requests] reject did not complete', expect.anything());
    } finally {
      error.mockRestore();
    }
  });

  it('answers the offer that was on screen when the window opened', async () => {
    const reject = vi.fn(async () => undefined);
    const options = { reasons: [], reject };
    const el = await openReject(options);
    act(() => root!.render(rejectDialog(options, 5)));
    await click(confirmReject(el));
    expect(reject).toHaveBeenCalledWith({ rfqId: RFQ_ID, expectedRevisionNumber: 4, comment: '' });
  });
});

describe('the change-request window (FR-030)', () => {
  type Request = (input: RfqChangeRequestInput) => Promise<{ refusal: RfqChangeRequestRefusal } | void>;
  const changeDialog = (request: Request, revision = 4): ReactNode => (
    <RfqChangeRequestDialog rfqId={RFQ_ID} expectedRevisionNumber={revision} locale="en-US" requestChangeAction={request} />
  );
  async function openChange(request: Request): Promise<HTMLElement> {
    const el = mount(changeDialog(request));
    await click(el.querySelector('button[aria-haspopup="dialog"]'));
    return el;
  }
  const confirmChange = (el: HTMLElement): Element | null => el.querySelector('[data-testid="change-confirm"]')!.closest('button');

  it('sends nothing for an empty or blank comment and says so beside the field', async () => {
    const request = vi.fn(async () => undefined);
    const el = await openChange(request);
    await click(confirmChange(el));
    await type(comment(el), '   ');
    await click(confirmChange(el));

    expect(request).not.toHaveBeenCalled();
    expect(dialogOpen(el)).toBe(true);
    expect(comment(el).getAttribute('aria-invalid')).toBe('true');
    expect(describedText(el, comment(el))).toContain(t('account.quoteRequest.change.commentMissing'));
    expect(document.activeElement).toBe(comment(el));

    await type(comment(el), 'Please quote 500 pieces instead of 300');
    await click(confirmChange(el));
    expect(request).toHaveBeenCalledWith({
      rfqId: RFQ_ID,
      expectedRevisionNumber: 4,
      comment: 'Please quote 500 pieces instead of 300',
    });
  });

  it.each([
    ['rateLimited', async () => ({ refusal: 'rateLimited' as const }), 'account.quoteRequest.change.rateLimited'],
    ['signedOut', async () => ({ refusal: 'signedOut' as const }), 'account.quoteRequest.signedOut'],
    ['failed', async () => ({ refusal: 'failed' as const }), 'account.quoteRequest.change.failed'],
    ['a call that never answers', async () => Promise.reject(new TypeError('Failed to fetch')), 'account.quoteRequest.change.failed'],
  ] as const)('keeps the window and the comment for %s, in view, the focus on the confirm', async (_case, request, key) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const el = await openChange(request);
      await type(comment(el), 'Shorter delivery, please');
      await click(confirmChange(el));
      expect(dialogOpen(el)).toBe(true);
      expect(comment(el).value).toBe('Shorter delivery, please');
      expect(statusText(el)).toBe(t(key));
      expect(scrolled).toEqual([el.querySelector('[role="status"] > p')]);
      expect(document.activeElement).toBe(confirmChange(el));
    } finally {
      error.mockRestore();
    }
  });

  it('logs a call that never answers', async () => {
    const lost = new TypeError('Failed to fetch');
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const el = await openChange(async () => Promise.reject(lost));
      await type(comment(el), 'Shorter delivery, please');
      await click(confirmChange(el));
      expect(error).toHaveBeenCalledWith(expect.any(String), lost);
    } finally {
      error.mockRestore();
    }
  });

  it('hands the redirect of a change request that went through to the router, not to the window', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const el = await openChange(async () => redirect(`/quote-requests/${RFQ_ID}`));
      await type(comment(el), 'Shorter delivery, please');
      await expect(click(confirmChange(el))).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
      expect(error).not.toHaveBeenCalledWith('[quote-requests] change request did not complete', expect.anything());
    } finally {
      error.mockRestore();
    }
  });

  it('asks the change of the offer that was on screen when the window opened', async () => {
    const request = vi.fn(async () => undefined);
    const el = await openChange(request);
    act(() => root!.render(changeDialog(request, 5)));
    await type(comment(el), 'Shorter delivery, please');
    await click(confirmChange(el));
    expect(request).toHaveBeenCalledWith({ rfqId: RFQ_ID, expectedRevisionNumber: 4, comment: 'Shorter delivery, please' });
  });
});
