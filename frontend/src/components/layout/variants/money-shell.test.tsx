import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import { render } from '@/test/render';
import { AI_LINKS, NAV_LINKS, TOOLS_LINKS } from '@/lib/nav-links';
import { useCommandPaletteStore } from '@/store/commandPaletteStore';
import { useMobileAddActionStore } from '@/store/mobileAddActionStore';
import { MONEY_RELATED_REPORTS } from '@/lib/money-related-reports';
import { SHELL_RAIL_VARIANTS, SHELL_STRIP_VARIANTS } from './money-shell';
import { useDemoStore } from '@/store/demoStore';

const nav = vi.hoisted(() => ({ pathname: '/transactions', push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, back: vi.fn(), forward: vi.fn() }),
}));

const visible = vi.hoisted(() => ({
  value: {
    isDelegateView: false,
    visibleNavLinks: [] as typeof NAV_LINKS,
    visibleToolsLinks: [] as typeof TOOLS_LINKS,
    visibleAiLinks: [] as typeof AI_LINKS,
    showAiMenu: true,
  },
}));
vi.mock('@/hooks/useVisibleNavLinks', () => ({ useVisibleNavLinks: () => visible.value }));

const helpForPage = vi.fn();
const searchHelp = vi.fn();
vi.mock('@/hooks/useHelpMenuEntries', () => ({
  useHelpMenuEntries: () => ({
    helpForPage: { key: 'helpForPage', label: 'Help on this page', onClick: helpForPage, Icon: () => null },
    actions: [{ key: 'search', label: 'Search help', onClick: searchHelp, Icon: () => null }],
    links: [],
  }),
}));

const owner = Symbol('page');

beforeEach(() => {
  nav.pathname = '/transactions';
  nav.push.mockClear();
  visible.value = {
    isDelegateView: false,
    visibleNavLinks: NAV_LINKS,
    visibleToolsLinks: TOOLS_LINKS,
    visibleAiLinks: AI_LINKS,
    showAiMenu: true,
  };
  useMobileAddActionStore.setState({ action: null });
  useDemoStore.setState({ isDemoMode: false });
  useCommandPaletteStore.setState({ open: false, newTransactionRequest: null });
});

describe('Money Tools strip', () => {
  it('lists every Tools page on a Tools page, the current one marked', () => {
    nav.pathname = '/payees/abc';
    render(createElement(SHELL_STRIP_VARIANTS.money!, {}));
    const strip = screen.getByRole('navigation', { name: 'Tools' });
    expect(within(strip).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(TOOLS_LINKS.map((l) => l.href));
    expect(within(strip).getByRole('link', { name: 'Payees' })).toHaveAttribute('aria-current', 'page');
    expect(within(strip).getByRole('link', { name: 'Categories' })).not.toHaveAttribute('aria-current');
  });

  it('lists only the Tools pages this reader can reach', () => {
    nav.pathname = '/payees';
    visible.value = { ...visible.value, visibleToolsLinks: TOOLS_LINKS.filter((l) => l.href === '/payees' || l.href === '/tags') };
    render(createElement(SHELL_STRIP_VARIANTS.money!, {}));
    expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/payees', '/tags']);
  });

  it('draws nothing outside Tools, where the pane reaches the pages that belong to the page', () => {
    for (const pathname of ['/transactions', '/investments', '/settings']) {
      nav.pathname = pathname;
      const { container, unmount } = render(createElement(SHELL_STRIP_VARIANTS.money!, {}));
      expect(container, pathname).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('draws nothing in the other styles', () => {
    nav.pathname = '/payees';
    const { container } = render(createElement(SHELL_STRIP_VARIANTS.standard, {}));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Money task rail', () => {
  it("offers the page's own new action first, then Find, Reconcile and Import", () => {
    nav.pathname = '/bills';
    const run = vi.fn();
    useMobileAddActionStore.setState({ action: { owner, label: 'New bill', run } });
    render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
    const tasks = screen.getByRole('region', { name: 'Common tasks' });
    const names = Array.from(tasks.querySelectorAll('li')).map((li) => li.textContent);
    expect(names).toEqual(['New bill', 'Find anything', 'Balance an account', 'Import a statement']);
    fireEvent.click(screen.getByRole('button', { name: 'New bill' }));
    expect(run).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Find anything' }));
    expect(useCommandPaletteStore.getState().open).toBe(true);
  });

  it('offers Record or pay bills under New transaction on the Transactions page only', () => {
    render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
    const tasks = screen.getByRole('region', { name: 'Common tasks' });
    const names = Array.from(tasks.querySelectorAll('li')).map((li) => li.textContent);
    expect(names.slice(0, 2)).toEqual(['New transaction', 'Record or pay bills']);
    expect(screen.getByRole('link', { name: 'Record or pay bills' })).toHaveAttribute('href', '/bills');
  });

  it.each([
    ['another page', '/reports', NAV_LINKS],
    ['a reader without Bills & Deposits', '/transactions', NAV_LINKS.filter((l) => l.href !== '/bills')],
  ])('leaves Record or pay bills out on %s', (_label, pathname, links) => {
    nav.pathname = pathname;
    visible.value = { ...visible.value, visibleNavLinks: links };
    render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
    expect(screen.queryByRole('link', { name: 'Record or pay bills' })).toBeNull();
  });

  it("lists each choice of a page whose new button is a menu", () => {
    const first = vi.fn();
    useMobileAddActionStore.setState({
      action: {
        owner,
        label: 'New',
        run: first,
        choices: () => [
          { key: 'cash', label: 'Cash transaction', run: first },
          { key: 'trade', label: 'Trade', run: vi.fn() },
        ],
      },
    });
    render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
    expect(screen.getByRole('button', { name: 'Cash transaction' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Trade' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
  });

  it("names a choice by its task label where it stands alone, as the Reports page's do", () => {
    const standard = vi.fn();
    useMobileAddActionStore.setState({
      action: {
        owner,
        label: 'New Report',
        run: standard,
        choices: () => [
          { key: 'standard', label: 'Standard Report', taskLabel: 'New Standard Report', run: standard },
          { key: 'investment', label: 'Investment Report', taskLabel: 'New Investment Report', run: vi.fn() },
        ],
      },
    });
    render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
    fireEvent.click(screen.getByRole('button', { name: 'New Standard Report' }));
    expect(standard).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'New Investment Report' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Standard Report' })).toBeNull();
  });

  it('falls back to a new transaction on a page that registered no action', () => {
    nav.pathname = '/reports';
    render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
    fireEvent.click(screen.getByRole('button', { name: 'New transaction' }));
    expect(useCommandPaletteStore.getState().newTransactionRequest).toEqual({ payee: null });
    expect(nav.push).toHaveBeenCalledWith('/transactions');
  });

  it('offers a delegate without Transactions, Tools or reconciling none of those tasks', () => {
    visible.value = {
      ...visible.value,
      isDelegateView: true,
      visibleNavLinks: NAV_LINKS.filter((l) => l.href === '/bills'),
      visibleToolsLinks: [],
    };
    render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
    expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Balance an account' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Import a statement' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Find anything' })).toBeInTheDocument();
  });

  describe('Related reports', () => {
    const section = () => screen.queryByRole('region', { name: 'Related reports' });

    it("lists the reports that read the page's figures, each opening the report", () => {
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      const links = within(section()!).getAllByRole('link');
      expect(links.map((link) => link.getAttribute('href'))).toEqual(
        MONEY_RELATED_REPORTS['/transactions'].map((id) => `/reports/${id}`),
      );
      expect(within(section()!).getByRole('link', { name: 'Spending by Category' })).toHaveAttribute(
        'href',
        '/reports/spending-by-category',
      );
    });

    it("follows the page: an account's page lists the account reports", () => {
      nav.pathname = '/accounts/abc';
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(within(section()!).getByRole('link', { name: 'Net Worth Over Time' })).toHaveAttribute('href', '/reports/net-worth');
    });

    it('is left out where no report relates to the page, and on the Reports page', () => {
      nav.pathname = '/settings';
      const { unmount } = render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(section()).toBeNull();
      unmount();
      nav.pathname = '/reports';
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(section()).toBeNull();
    });

    it('is left out for a reader without the Reports page', () => {
      visible.value = {
        ...visible.value,
        isDelegateView: true,
        visibleNavLinks: NAV_LINKS.filter((l) => l.href !== '/reports'),
      };
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(section()).toBeNull();
    });
  });

  describe('Related settings', () => {
    const section = () => screen.queryByRole('region', { name: 'Related settings' });
    const links = () => within(section()!).getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')]);

    it("lists what sets up the register: payees, categories, tags, institutions, rules and bank sync", () => {
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(links()).toEqual([
        ['Payees', '/payees'],
        ['Categories', '/categories'],
        ['Tags', '/tags'],
        ['Institutions', '/institutions'],
        ['Rules', '/rules'],
        ['Bank Sync', '/settings/bank-sync'],
      ]);
    });

    it('lists securities, currencies and institutions on the Investments page', () => {
      nav.pathname = '/investments';
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(links().map(([, href]) => href)).toEqual(['/securities', '/currencies', '/institutions']);
    });

    it("offers a delegate only the Tools pages they can reach, and none of the owner's Settings", () => {
      visible.value = {
        ...visible.value,
        isDelegateView: true,
        visibleToolsLinks: TOOLS_LINKS.filter((l) => l.href === '/payees'),
      };
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(links()).toEqual([['Payees', '/payees']]);
    });

    it('offers the demo only the Settings sections the demo shows', () => {
      useDemoStore.setState({ isDemoMode: true });
      nav.pathname = '/accounts';
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(links().map(([, href]) => href)).toEqual(['/institutions', '/currencies']);
    });

    it('is left out on a page with nothing to set up', () => {
      nav.pathname = '/settings';
      render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
      expect(section()).toBeNull();
    });
  });

  it("offers the Help menu's entries under Learn about", () => {
    render(createElement(SHELL_RAIL_VARIANTS.money!, {}));
    expect(screen.getByRole('region', { name: 'Learn about' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Help on this page' }));
    expect(helpForPage).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Search help' }));
    expect(searchHelp).toHaveBeenCalled();
  });

  it('draws nothing in the other styles', () => {
    const { container } = render(createElement(SHELL_RAIL_VARIANTS.standard, {}));
    expect(container).toBeEmptyDOMElement();
  });
});
