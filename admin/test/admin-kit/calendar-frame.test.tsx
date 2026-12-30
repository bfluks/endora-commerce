import { useRef, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  CALENDAR_VIEWS,
  CalendarFrame,
  type CalendarFrameProps,
  type CalendarView,
  type DayKey,
} from '@endora-commerce/admin-kit/components';
import { AppLanguageContext } from '@endora-commerce/admin-kit/i18n';
import { useNarrowContainer, useNarrowScreen } from '@endora-commerce/admin-kit/lib';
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

function show(overrides: Partial<CalendarFrameProps> = {}): {
  onNavigate: ReturnType<typeof vi.fn>;
  onRetry: ReturnType<typeof vi.fn>;
  unmount: () => void;
} {
  const onNavigate = vi.fn();
  const onRetry = vi.fn();
  const { unmount } = renderWithI18n(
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
  return { onNavigate, onRetry, unmount };
}

/** A caller that holds the view and the date, as a screen does, and records every move. */
function Controlled(props: { onNavigate: (view: CalendarView, date: DayKey) => void }): ReactNode {
  const [at, setAt] = useState<{ view: 'month' | 'week'; date: DayKey }>({ view: 'week', date: '2027-03-01' });
  return (
    <CalendarFrame
      views={['month', 'week']}
      view={at.view}
      date={at.date}
      today={GIVEN_TODAY}
      onNavigate={(view, date): void => {
        props.onNavigate(view, date);
        setAt({ view, date });
      }}
      state="ready"
      hasEntries
      messages={MESSAGES}
      onRetry={(): void => undefined}
    >
      <p>drawn days</p>
    </CalendarFrame>
  );
}

function showControlled(): ReturnType<typeof vi.fn> {
  const onNavigate = vi.fn();
  renderWithI18n(
    <AppLanguageContext.Provider value={{ language: 'en', setLanguage: (): void => {} }}>
      <Controlled onNavigate={onNavigate} />
    </AppLanguageContext.Provider>,
    EN,
  );
  return onNavigate;
}

const goToDateField = (): HTMLInputElement =>
  screen.getByRole('textbox', { name: core('calendar.goToDate') }) as HTMLInputElement;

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

  it('marks the given today in the calendar of Go to date, not the browser’s', () => {
    // The browser's day and the given one in the same month, so the grid shows both.
    show({ date: '2026-10-01', today: '2026-10-20' });
    fireEvent.click(within(goToDateField().parentElement as HTMLElement).getByRole('button'));
    const grid = within(screen.getByRole('dialog')).getByRole('grid');
    const marked = within(grid)
      .getAllByRole('gridcell')
      .filter((cell) => cell.getAttribute('aria-current') === 'date');
    expect(marked).toEqual([within(grid).getByRole('gridcell', { name: 'Tuesday, October 20, 2026' })]);
    expect(within(grid).getByRole('gridcell', { name: 'Thursday, October 8, 2026' }).getAttribute('aria-current')).toBeNull();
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

  it('does not navigate to a year paused half-typed, and goes once the year is whole', () => {
    const { onNavigate } = show();
    const field = goToDateField();
    // A year typed over a padded one passes through 0202 on its way to 2027: a whole date, not the one meant.
    fireEvent.change(field, { target: { value: '12/24/0202' } });
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(onNavigate).not.toHaveBeenCalled();
    // Control: the same field, the year finished, navigates.
    fireEvent.change(field, { target: { value: '12/24/2027' } });
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('week', '2027-12-24');
  });

  it('starts an emptied field at the given today with an arrow key, and goes there', () => {
    const { onNavigate } = show();
    const field = goToDateField();
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('week', GIVEN_TODAY);
  });

  it('goes to the typed date in the view switched to before its pause ended', () => {
    const onNavigate = showControlled();
    fireEvent.change(goToDateField(), { target: { value: '12/24/2027' } });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.click(screen.getByRole('radio', { name: core('calendar.view.month') }));
    expect(onNavigate).toHaveBeenLastCalledWith('month', '2027-03-01');
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(onNavigate).toHaveBeenCalledTimes(2);
    expect(onNavigate).toHaveBeenLastCalledWith('month', '2027-12-24');
  });
});

describe('CalendarFrame — moving keeps the place', () => {
  it('keeps the focus on Next once the date it moved to is drawn', async () => {
    const onNavigate = showControlled();
    const next = screen.getByRole('button', { name: core('calendar.next.week') });
    const before = screen.getByRole('heading').textContent;
    await userEvent.click(next);
    expect(onNavigate).toHaveBeenCalledWith('week', '2027-03-08');
    // The new range is drawn — its title is another — and the same button still has the focus.
    expect(screen.getByRole('heading').textContent).not.toBe(before);
    expect(next.isConnected).toBe(true);
    expect(document.activeElement).toBe(next);
  });
});

describe('CalendarFrame — a control that goes away leaves focus on the range title', () => {
  /** A caller whose read fails until Retry, and whose range is empty: Retry and Back to today both go away when pressed. */
  function Recovering(props: { date: DayKey | null; focusTitle?: number | undefined }): ReactNode {
    const [at, setAt] = useState<{ state: 'error' | 'ready'; date: DayKey | null }>({ state: 'error', date: props.date });
    return (
      <CalendarFrame
        views={['month', 'week']}
        view="week"
        date={at.date}
        today={GIVEN_TODAY}
        onNavigate={(_view, date): void => setAt({ state: 'ready', date })}
        state={at.state}
        hasEntries={false}
        messages={MESSAGES}
        onRetry={(): void => setAt({ state: 'ready', date: '2027-03-01' })}
        focusTitle={props.focusTitle}
      >
        <p>drawn days</p>
      </CalendarFrame>
    );
  }

  function showRecovering(date: DayKey | null, focusTitle?: number): ReturnType<typeof renderWithI18n> {
    return renderWithI18n(
      <AppLanguageContext.Provider value={{ language: 'en', setLanguage: (): void => {} }}>
        <Recovering date={date} focusTitle={focusTitle} />
      </AppLanguageContext.Provider>,
      EN,
    );
  }

  it('after Retry, also when the title is only drawn by the answer Retry brings', async () => {
    showRecovering(null);
    expect(screen.queryByRole('heading')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: core('common.action.retry') }));
    expect(document.activeElement).toBe(screen.getByRole('heading'));
  });

  it('after Back to today', async () => {
    showRecovering('2027-03-01');
    await userEvent.click(screen.getByRole('button', { name: core('common.action.retry') }));
    await userEvent.click(screen.getByRole('button', { name: core('calendar.backToToday') }));
    expect(document.activeElement).toBe(screen.getByRole('heading'));
    expect(screen.getByRole('heading')).toHaveTextContent('15');
  });

  it('when the caller asks for it by a new value, and not for the first one', () => {
    const view = showRecovering('2027-03-01', 1);
    expect(document.activeElement).toBe(document.body);
    view.rerender(
      <AppLanguageContext.Provider value={{ language: 'en', setLanguage: (): void => {} }}>
        <Recovering date="2027-03-01" focusTitle={2} />
      </AppLanguageContext.Provider>,
    );
    expect(document.activeElement).toBe(screen.getByRole('heading'));
  });
});

describe('CalendarFrame — before its days are known', () => {
  it('disables Today, Previous, Next, Go to date and the switch, and says it is loading', () => {
    show({ date: null, today: null, state: 'loading' });
    expect(screen.getByRole('button', { name: core('calendar.today') })).toBeDisabled();
    expect(screen.getByRole('button', { name: core('calendar.previous.week') })).toBeDisabled();
    expect(screen.getByRole('button', { name: core('calendar.next.week') })).toBeDisabled();
    expect(goToDateField()).toBeDisabled();
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(MESSAGES.loading);
  });

  it('enables them all once it is given its days', () => {
    show({ state: 'loading' });
    expect(screen.getByRole('button', { name: core('calendar.today') })).toBeEnabled();
    expect(screen.getByRole('button', { name: core('calendar.previous.week') })).toBeEnabled();
    expect(screen.getByRole('button', { name: core('calendar.next.week') })).toBeEnabled();
    expect(goToDateField()).toBeEnabled();
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeEnabled();
  });

  it('disables only Today when only today is unknown', () => {
    show({ today: null });
    expect(screen.getByRole('button', { name: core('calendar.today') })).toBeDisabled();
    expect(screen.getByRole('button', { name: core('calendar.next.week') })).toBeEnabled();
  });

  it('says it failed, and Retry calls back', async () => {
    const { onRetry, onNavigate } = show({ date: null, today: null, state: 'error' });
    const alert = screen.getByText(MESSAGES.error).closest('[role="alert"]') as HTMLElement;
    await userEvent.click(within(alert).getByRole('button', { name: EN.core!['common.action.retry']! }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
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

  it('says a notice once the range is read, and not while loading or in error', () => {
    const notice = 'Only part of the range is shown';
    const ready = show({ notice });
    expect(screen.getByRole('status')).toHaveTextContent(notice);
    ready.unmount();
    const loading = show({ notice, state: 'loading' });
    expect(screen.getByRole('status')).toHaveTextContent(MESSAGES.loading);
    expect(screen.getByRole('status')).not.toHaveTextContent(notice);
    loading.unmount();
    show({ notice, state: 'error' });
    expect(screen.getByText(MESSAGES.error)).toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveTextContent(notice);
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

describe('useNarrowScreen', () => {
  /** A window whose width can change, answering `max-width` queries and telling their listeners. */
  function resizableWindow(initial: number): (width: number) => void {
    let width = initial;
    const lists: { query: string; listeners: Set<() => void> }[] = [];
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string): MediaQueryList => {
        const max = Number(/max-width:\s*([\d.]+)px/.exec(query)?.[1] ?? Number.POSITIVE_INFINITY);
        const entry = { query, listeners: new Set<() => void>() };
        lists.push(entry);
        return {
          get matches(): boolean {
            return width <= max;
          },
          media: query,
          onchange: null,
          addListener: () => undefined,
          removeListener: () => undefined,
          addEventListener: (_type: string, listener: () => void): void => {
            entry.listeners.add(listener);
          },
          removeEventListener: (_type: string, listener: () => void): void => {
            entry.listeners.delete(listener);
          },
          dispatchEvent: () => false,
        } as unknown as MediaQueryList;
      },
    });
    return (next: number): void => {
      width = next;
      act(() => {
        for (const entry of lists) for (const listener of entry.listeners) listener();
      });
    };
  }

  function Probe(): ReactNode {
    return <p>{useNarrowScreen() ? 'narrow' : 'wide'}</p>;
  }

  it('follows the window as it is resized across 640 px, both ways', () => {
    const resize = resizableWindow(1024);
    render(<Probe />);
    expect(screen.getByText('wide')).toBeInTheDocument();
    resize(390);
    expect(screen.getByText('narrow')).toBeInTheDocument();
    resize(800);
    expect(screen.getByText('wide')).toBeInTheDocument();
  });
});

describe('useNarrowContainer — the width of the calendar itself, not of the window', () => {
  /** Every element measures `width`; a resize reports it to every observer. */
  function containerWidth(initial: number): (next: number) => void {
    let width = initial;
    const callbacks = new Set<ResizeObserverCallback>();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width }) as DOMRect);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(): void {
          callbacks.add(this.callback);
        }
        unobserve(): void {}
        disconnect(): void {
          callbacks.delete(this.callback);
        }
      },
    );
    return (next: number): void => {
      width = next;
      act(() => {
        for (const callback of callbacks) {
          callback([{ contentRect: { width: next } } as ResizeObserverEntry], {} as ResizeObserver);
        }
      });
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function Probe(props: { minWidth: number }): ReactNode {
    const ref = useRef<HTMLDivElement>(null);
    return <div ref={ref}>{useNarrowContainer(ref, props.minWidth) ? 'narrow' : 'wide'}</div>;
  }

  it('is narrow in a narrow container on a wide window, from the first render on', () => {
    containerWidth(500);
    render(<Probe minWidth={896} />);
    expect(screen.getByText('narrow')).toBeInTheDocument();
  });

  it('does not flip back and forth at the line: wide again only 32 px past it', () => {
    const resize = containerWidth(1000);
    render(<Probe minWidth={896} />);
    expect(screen.getByText('wide')).toBeInTheDocument();
    resize(890);
    expect(screen.getByText('narrow')).toBeInTheDocument();
    // A scrollbar's worth wider: still narrow.
    resize(910);
    expect(screen.getByText('narrow')).toBeInTheDocument();
    resize(930);
    expect(screen.getByText('wide')).toBeInTheDocument();
    // And narrow again only under the line.
    resize(900);
    expect(screen.getByText('wide')).toBeInTheDocument();
  });
});
