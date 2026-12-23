import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RouteTabs } from '@endora-commerce/admin-kit/ui';
import { renderWithI18n } from '../helpers/render-with-i18n';

/**
 * Route-driven tabs, as opposed to the in-page `useState` tabs the admin
 * already had. Three surfaces need the same thing — feeds/templates, the two
 * order-entry modes, invoices/templates — so the "which one is current" rule
 * lives here once.
 *
 * `.b2b-tab.is-active` is the only active style the design system defines;
 * `b2b-tab--active` matches no rule at all, which is why this asserts the
 * exact class rather than merely "some active class".
 */

const TABS = [
  { to: '/product-feeds', label: 'Feeds' },
  { to: '/product-feeds/templates', label: 'Templates' },
];

function renderAt(path: string): void {
  renderWithI18n(
    <MemoryRouter initialEntries={[path]}>
      <RouteTabs tabs={TABS} />
    </MemoryRouter>,
  );
}

describe('RouteTabs', () => {
  it('renders one link per tab inside a tablist', () => {
    renderAt('/product-feeds');
    const list = screen.getByRole('tablist');
    const links = [...list.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/product-feeds',
      '/product-feeds/templates',
    ]);
  });

  it('marks the tab matching the current route as selected', () => {
    renderAt('/product-feeds');
    const feeds = screen.getByRole('tab', { name: 'Feeds' });
    expect(feeds.getAttribute('aria-selected')).toBe('true');
    expect(feeds.className).toContain('is-active');
    expect(screen.getByRole('tab', { name: 'Templates' }).getAttribute('aria-selected')).toBe(
      'false',
    );
  });

  it('uses the design system active class, not the one that matches no CSS rule', () => {
    renderAt('/product-feeds/templates');
    const templates = screen.getByRole('tab', { name: 'Templates' });
    expect(templates.className).toContain('b2b-tab');
    expect(templates.className).toContain('is-active');
    expect(templates.className).not.toContain('b2b-tab--active');
  });

  it('keeps a parent tab inactive while a sibling child route is open', () => {
    // `/product-feeds` is a prefix of `/product-feeds/templates`, so a default
    // prefix match would light up both tabs at once.
    renderAt('/product-feeds/templates');
    expect(screen.getByRole('tab', { name: 'Feeds' }).getAttribute('aria-selected')).toBe('false');
    expect(screen.getByRole('tab', { name: 'Templates' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('keeps a tab active on its own deeper routes', () => {
    // A template editor is still "Templates"; losing the highlight there would
    // tell the operator they had left the section.
    renderAt('/product-feeds/templates/abc-123');
    expect(screen.getByRole('tab', { name: 'Templates' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('treats a feed detail route as the Feeds tab', () => {
    renderAt('/product-feeds/some-feed-id');
    expect(screen.getByRole('tab', { name: 'Feeds' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: 'Templates' }).getAttribute('aria-selected')).toBe(
      'false',
    );
  });

  describe('the active tab in view (a strip wider than a 320 px screen)', () => {
    const FOUR = [
      { to: '/a', label: 'First' },
      { to: '/b', label: 'Second' },
      { to: '/c', label: 'Third' },
      { to: '/d', label: 'Fourth' },
    ];
    const scrolled: Array<{ left: number; behavior: string | undefined }> = [];
    const original = HTMLElement.prototype.getBoundingClientRect;

    afterEach(() => {
      HTMLElement.prototype.getBoundingClientRect = original;
      scrolled.length = 0;
      vi.unstubAllGlobals();
    });

    /** The strip 300 px wide, each tab 120 px, so the fourth sits past its right edge. */
    function layOut(reduced: boolean): void {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
        const index = FOUR.findIndex((tab) => tab.label === this.textContent);
        const box = this.classList.contains('b2b-tabs-scroll') ? { left: 0, width: 300 } : index >= 0 ? { left: index * 120, width: 120 } : { left: 0, width: 0 };
        return { ...box, right: box.left + box.width, top: 0, bottom: 40, height: 40, x: box.left, y: 0, toJSON: () => box } as DOMRect;
      };
      HTMLElement.prototype.scrollTo = function (this: HTMLElement, options?: ScrollToOptions | number): void {
        if (typeof options === 'object') scrolled.push({ left: options.left ?? 0, behavior: options.behavior });
      } as HTMLElement['scrollTo'];
    }

    function renderFourAt(path: string): void {
      renderWithI18n(
        <MemoryRouter initialEntries={[path]}>
          <RouteTabs tabs={FOUR} />
        </MemoryRouter>,
      );
    }

    it('scrolls the strip sideways, and only the strip, to bring an active tab past its edge into view', () => {
      layOut(false);
      const focused = document.activeElement;
      renderFourAt('/d');
      // 360 + 120 = 480 is the tab's right edge; the strip shows 300 of it.
      expect(scrolled).toEqual([{ left: 180, behavior: 'smooth' }]);
      expect(document.activeElement).toBe(focused);
    });

    it('jumps rather than glides for somebody who asks for reduced motion', () => {
      layOut(true);
      renderFourAt('/d');
      expect(scrolled).toEqual([{ left: 180, behavior: 'auto' }]);
    });

    it('does not scroll for an active tab already in view', () => {
      layOut(false);
      renderFourAt('/a');
      expect(scrolled).toEqual([]);
    });
  });
});
