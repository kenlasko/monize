import { describe, expect, it } from 'vitest';
import { AI_LINKS, NAV_LINKS, TOOLS_LINKS } from './nav-links';
import { MONEY_SECTION_PAGES, moneyCanReconcile, moneySectionLinks } from './money-sections';

const everything = { navLinks: NAV_LINKS, groups: [TOOLS_LINKS, AI_LINKS], canReconcile: true };
const hrefs = (pathname: string, input = everything) =>
  moneySectionLinks({ pathname, ...input }).map((l) => l.href);

describe('moneySectionLinks', () => {
  it("lists a tab's pages, the tab's own first, on the tab and on a page below it", () => {
    expect(hrefs('/transactions')).toEqual(MONEY_SECTION_PAGES['/transactions']);
    expect(hrefs('/accounts/abc')).toEqual(['/accounts', '/institutions', '/reconcile']);
    expect(hrefs('/dashboard')[0]).toBe('/dashboard');
  });

  it("lists a dropdown's own entries on a page the dropdown holds", () => {
    expect(hrefs('/payees')).toEqual(TOOLS_LINKS.map((l) => l.href));
    expect(hrefs('/ai')).toEqual(AI_LINKS.map((l) => l.href));
  });

  it('falls back to the first section listing a page no tab or dropdown claims', () => {
    expect(hrefs('/reconcile')).toEqual(MONEY_SECTION_PAGES['/transactions']);
  });

  it('draws nothing for a page no section lists', () => {
    expect(hrefs('/warranty-claims-unknown')).toEqual([]);
  });

  it('never lists a page this session cannot reach', () => {
    // A delegate without Tools or AI: no Rules, Import, Insights or Taxes,
    // and no Reconcile, which the server refuses a delegate.
    const navLinks = NAV_LINKS.filter((l) => l.href !== '/accounts');
    const delegate = { navLinks, groups: [], canReconcile: moneyCanReconcile(true, navLinks) };
    expect(hrefs('/transactions', delegate)).toEqual(['/transactions']);
    expect(hrefs('/reports', delegate)).toEqual(['/reports']);
  });

  it('offers Reconcile only to an owner who can reach Transactions', () => {
    expect(moneyCanReconcile(false, NAV_LINKS)).toBe(true);
    expect(moneyCanReconcile(true, NAV_LINKS)).toBe(false);
    const withoutTransactions = NAV_LINKS.filter((l) => l.href !== '/transactions');
    expect(moneyCanReconcile(false, withoutTransactions)).toBe(false);
    expect(hrefs('/accounts/abc', { ...everything, canReconcile: false })).toEqual([
      '/accounts',
      '/institutions',
    ]);
  });

  it('labels each page with its navigation key', () => {
    const links = moneySectionLinks({ pathname: '/transactions', ...everything });
    expect(links.find((l) => l.href === '/reconcile')?.labelKey).toBe('reconcile');
    expect(links.find((l) => l.href === '/rules')?.labelKey).toBe('rules');
    expect(moneySectionLinks({ pathname: '/dashboard', ...everything })[0].labelKey).toBe('home');
  });
});
