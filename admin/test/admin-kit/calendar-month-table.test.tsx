import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CalendarMonthTable, type CalendarMonthTableProps } from '@endora-commerce/admin-kit/components';
import { AppLanguageContext } from '@endora-commerce/admin-kit/i18n';
import { renderWithI18n } from '../helpers/render-with-i18n';
import { shippedCoreBundle } from '../helpers/core-bundle';

/**
 * The month of every calendar of the Admin UI (`specs/226-department-tasks/`
 * research R8, T105; first written as CRM's month, `specs/143-crm-sales-opportunities/`
 * research N-CAL10): a real table of six weeks from Monday that draws an entry
 * through the function it is given, three a day and then "+N more".
 */

const EN = shippedCoreBundle('en');

interface Item {
  id: string;
  title: string;
}

const items = (day: string, count: number): Item[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${day}-${index}`, title: `Item ${index + 1} of ${day}` }));

function show(byDay: Record<string, Item[]>, overrides: Partial<CalendarMonthTableProps<Item>> = {}): ReturnType<typeof vi.fn> {
  const onMore = vi.fn();
  renderWithI18n(
    <AppLanguageContext.Provider value={{ language: 'en', setLanguage: (): void => {} }}>
      <CalendarMonthTable<Item>
        date="2026-10-08"
        today="2026-10-21"
        caption="October 2026"
        entriesOf={(day): readonly Item[] => byDay[day] ?? []}
        entryKey={(item): string => item.id}
        renderEntry={(item): string => item.title}
        moreLabel={(count, date): string => `${count} more on ${date}`}
        onMore={onMore}
        {...overrides}
      />
    </AppLanguageContext.Provider>,
    EN,
  );
  return onMore;
}

const cellOf = (day: string): HTMLElement =>
  screen.getByRole('table').querySelector(`time[datetime="${day}"]`)?.closest('td') as HTMLElement;

describe('CalendarMonthTable', () => {
  it('is a table named by its caption, with seven column headers and six weeks', () => {
    show({});
    const table = screen.getByRole('table', { name: 'October 2026' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    expect(within(table).getAllByRole('row')).toHaveLength(7);
    expect(within(table).getAllByRole('cell')).toHaveLength(42);
  });

  it('shows three of a day’s five entries and “+2”, which names that day to its callback', async () => {
    const onMore = show({ '2026-10-14': items('2026-10-14', 5) });
    const cell = cellOf('2026-10-14');
    expect(within(cell).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Item 1 of 2026-10-14',
      'Item 2 of 2026-10-14',
      'Item 3 of 2026-10-14',
    ]);
    const more = within(cell).getByRole('button', { name: '2 more on Wednesday, October 14' });
    await userEvent.click(more);
    expect(onMore).toHaveBeenCalledTimes(1);
    expect(onMore).toHaveBeenCalledWith('2026-10-14');
  });

  it('counts nothing from the first day whose entries are not all known, and says so on it and after it', async () => {
    const incomplete = {
      from: '2026-10-14',
      partial: 'Not all shown',
      partialLabel: (date: string): string => `${date}: not all shown`,
      unknown: 'Not shown',
    };
    const onMore = show({ '2026-10-13': items('2026-10-13', 5), '2026-10-14': items('2026-10-14', 5) }, { incomplete });
    // The day of the cut: three entries and no count, a control that does what “+N more” does.
    const cut = cellOf('2026-10-14');
    expect(within(cut).getAllByRole('listitem')).toHaveLength(3);
    expect(within(cut).queryByRole('button', { name: /more on/ })).toBeNull();
    await userEvent.click(within(cut).getByRole('button', { name: 'Wednesday, October 14: not all shown' }));
    expect(onMore).toHaveBeenCalledWith('2026-10-14');
    // A later day is not called empty.
    expect(cellOf('2026-10-15')).toHaveTextContent(incomplete.unknown);
    expect(cellOf('2026-11-08')).toHaveTextContent(incomplete.unknown);
    // The control: the day before the cut counts as ever, and says nothing of the cut.
    const before = cellOf('2026-10-13');
    expect(within(before).getByRole('button', { name: '2 more on Tuesday, October 13' })).toBeInTheDocument();
    expect(before).not.toHaveTextContent(incomplete.unknown);
    expect(cellOf('2026-10-12')).not.toHaveTextContent(incomplete.unknown);
  });

  it('counts nothing when a day’s entries all fit', () => {
    show({ '2026-10-14': items('2026-10-14', 3), '2026-10-15': items('2026-10-15', 4) });
    expect(within(cellOf('2026-10-14')).getAllByRole('listitem')).toHaveLength(3);
    expect(within(cellOf('2026-10-14')).queryByRole('button')).toBeNull();
    // The control: one more than fits is counted.
    expect(within(cellOf('2026-10-15')).getByRole('button', { name: '1 more on Thursday, October 15' })).toBeInTheDocument();
  });

  it('marks the today it is given, and no other day', () => {
    show({});
    const marked = screen.getByRole('table').querySelectorAll('[aria-current="date"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveAttribute('datetime', '2026-10-21');
  });

  it('draws no entry while loading', () => {
    show({ '2026-10-14': items('2026-10-14', 5) }, { loading: true });
    expect(screen.queryByText('Item 1 of 2026-10-14')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getAllByRole('cell')).toHaveLength(42);
  });
});
