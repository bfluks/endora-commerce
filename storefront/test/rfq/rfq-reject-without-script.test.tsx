import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { tForLocale } from '../../lib/i18n/messages';
import { visibleText } from '../account/i18n/text';
import type { RfqRejectFormState } from '../../components/rfq/RfqRejectWithoutScript';

/**
 * `specs/225-quote-decline-reasons/` — *Reject* without JavaScript, as the page renders it again with
 * the state its action answered (`useActionState`, here stubbed with that state).
 */
const answered = vi.hoisted(() => ({ state: null as RfqRejectFormState | null }));
vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useActionState: <S,>(_action: unknown, initial: S) => [answered.state ?? initial, () => undefined, false],
  };
});

const { RfqRejectWithoutScript } = await import('../../components/rfq/RfqRejectWithoutScript');

const t = tForLocale('en-US');
const REASONS = [
  { code: 'price_too_high', name: 'Price too high' },
  { code: 'delivery_time', name: 'Delivery time' },
];

function render(): string {
  return renderToString(
    <RfqRejectWithoutScript
      rfqId="11111111-2222-4333-8444-555555555555"
      revision={2}
      reasons={REASONS}
      locale="en-US"
      action={async (state) => state}
    />,
  );
}
const checked = (html: string): string[] =>
  [...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].filter((m) => m[0].includes('checked=""')).map((m) => /value="([^"]*)"/.exec(m[0])![1]!);
const textarea = (html: string): string => /<textarea[^>]*>([\s\S]*?)<\/textarea>/.exec(html)![1]!;

beforeEach(() => {
  answered.state = null;
});

describe('the decline without JavaScript, answered (specs/225-quote-decline-reasons)', () => {
  it('starts closed, empty and silent', () => {
    const html = render();
    expect(html).not.toMatch(/<details[^>]*\sopen=""/);
    expect(html).not.toContain('role="alert"');
    expect(checked(html)).toEqual([]);
    expect(textarea(html)).toBe('');
  });

  it.each([
    ['reasonRequired', 'price_too_high', 'account.quoteRequest.error.RFQ_DECLINE_REASON_REQUIRED'],
    ['reasonUnavailable', null, 'account.quoteRequest.error.RFQ_DECLINE_REASON_UNAVAILABLE'],
    ['failed', 'delivery_time', 'account.quoteRequest.rejectFailed'],
  ] as const)('shows %s open and focused, with the comment and the reason that was sent', (refusal, reasonCode, key) => {
    answered.state = { refusal, reasonCode, comment: 'Too dear\nfor us' };
    const html = render();
    expect(html).toMatch(/<details[^>]*\sopen=""/);
    const alert = /<p role="alert"[^>]*>[\s\S]*?<\/p>/.exec(html)?.[0] ?? '';
    expect(visibleText(alert)).toBe(t(key));
    expect(alert).toMatch(/^<p[^>]*\sautofocus=""/i);
    expect(checked(html)).toEqual(reasonCode === null ? [] : [reasonCode]);
    expect(textarea(html)).toBe('Too dear\nfor us');
  });
});
