import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CALENDAR_VIEWS, CalendarFrame, type CalendarFrameProps } from '@endora-commerce/admin-kit/components';
import { AppLanguageContext } from '@endora-commerce/admin-kit/i18n';
import { renderWithI18n } from '../helpers/render-with-i18n';
import { shippedCoreBundle } from '../helpers/core-bundle';

/**
 * The frame every calendar of the Admin UI stands in (`specs/226-department-tasks/`
 * research R8, T103): toolbar, *Today*, *Go to date*, the states in words. It
 * knows nothing of what is drawn inside it, and it does not ask the browser
 * what day it is — a calendar of tasks is told the server's today, which is
 * not the browser's for a reader in another zone.
 */

const EN = shippedCoreBundle('en');
const core = (key: string): string => EN.core![key]!;

/** The browser's day. */
const BROWSER_TODAY = '2026-10-08';
/** The day the frame is told it is — another one, as for a server in another zone. */
const GIVEN_TODAY = '2027-03-15';

const MESSAGES = { loading: 'Reading the days', empty: 'Nothing on these days', error: 'The days could not be read' };

function show(overrides: Partial<CalendarFrameProps> = {}): { onNavigate: ReturnType<typeof vi.fn>; onRetry: ReturnType<typeof vi.fn> } {
  const onNavigate = vi.fn();
  const onRetry = vi.fn();
  renderWithI18n(
    <AppLanguageContext.Provider value={{ language: 'en', setLanguage: (): void => {} }}>
      <CalendarFrame
        views={['month', 'week']}
        view="week"
        date="2027-03-01"
        today={GIVEN_TODAY}
        onNavigate={onNavigate}
        state="ready"
        hasEntries
        messages={MESSAGES}
        onRetry={onRetry}
        {...overrides}
      >
        <p>drawn days</p>
      </CalendarFrame>
    </AppLanguageContext.Provider>,
    EN,
  );
  return { onNavigate, onRetry };
}

describe('CalendarFrame — today is what it is told', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${BROWSER_TODAY}T10:00:00`) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('goes to the today it is given, not the browser’s', async () => {
    const { onNavigate } = show();
    await userEvent.click(screen.getByRole('button', { name: core('calendar.today') }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('week', GIVEN_TODAY);
  });

  it('offers the way back to today on an empty range away from the given today, and not on it', async () => {
    const onBrowserToday = show({ hasEntries: false, date: BROWSER_TODAY });
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(MESSAGES.empty);
    await userEvent.click(within(status).getByRole('button', { name: core('calendar.backToToday') }));
    expect(onBrowserToday.onNavigate).toHaveBeenCalledWith('week', GIVEN_TODAY);
  });

  it('offers no way back to today on the given today, though the browser’s day is another', () => {
    show({ hasEntries: false, date: GIVEN_TODAY });
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(MESSAGES.empty);
    expect(within(status).queryByRole('button')).toBeNull();
  });
});

describe('CalendarFrame — Go to date', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${BROWSER_TODAY}T10:00:00`) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('navigates once to a date being typed, after the typing stops — not to the dates on the way', () => {
    const { onNavigate } = show();
    const field = screen.getByRole('textbox', { name: core('calendar.goToDate') });
    // Typed one key at a time, each a change the field reports; some are whole dates on the way.
    const typed = '12/24/2027';
    for (let length = 1; length <= typed.length; length += 1) {
      fireEvent.change(field, { target: { value: typed.slice(0, length) } });
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(onNavigate).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('week', '2027-12-24');
  });
});

describe('CalendarFrame — its states, in words', () => {
  it('says it is loading and marks what it holds busy', () => {
    show({ state: 'loading' });
    expect(screen.getByRole('status')).toHaveTextContent(MESSAGES.loading);
    expect(screen.getByText('drawn days').closest('[aria-busy="true"]')).not.toBeNull();
  });

  it('says a range is empty only once it is read and holds nothing', () => {
    show({ hasEntries: true });
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
    expect(screen.getByText('drawn days').closest('[aria-busy="true"]')).toBeNull();
  });

  it('says it failed, and Retry calls back', async () => {
    const { onRetry } = show({ state: 'error' });
    const alert = screen.getByText(MESSAGES.error).closest('[role="alert"]') as HTMLElement;
    expect(alert).not.toBeNull();
    await userEvent.click(within(alert).getByRole('button', { name: EN.core!['common.action.retry']! }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('CalendarFrame — the words of every view', () => {
  // Composed from the view's code, so no scan of `t('…')` calls sees them: a view
  // added to the kit without its words would render a raw key on its arrows.
  it('names both arrows and the switch entry of every view, in English and in Polish', () => {
    const PL = shippedCoreBundle('pl');
    for (const view of CALENDAR_VIEWS) {
      for (const family of ['calendar.previous.', 'calendar.next.', 'calendar.view.']) {
        expect(EN.core![`${family}${view}`], `en ${family}${view}`).toBeTruthy();
        expect(PL.core![`${family}${view}`], `pl ${family}${view}`).toBeTruthy();
      }
    }
  });
});
