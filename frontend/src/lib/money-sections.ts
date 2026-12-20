import { isNavSectionActive } from '@/lib/nav-section';

/**
 * The Money UI style's section strip: the row of pages under the header's
 * tabs, the way Microsoft Money listed a section's pages (Account list,
 * Payees, Reconcile...) beneath its navigation bar.
 *
 * The strip follows the tab the header lights. A top-level tab lists the
 * pages that belong with it; a dropdown (Tools, AI, Admin) lists its own
 * entries; a page no tab claims (Reconcile) falls back to the first section
 * that lists it. Every href is checked against what this session can reach
 * before it is drawn, so a delegate never sees a page the header hides.
 */

/** Pages listed under each top-level tab, the tab's own page first. */
export const MONEY_SECTION_PAGES: Readonly<Record<string, readonly string[]>> = {
  '/dashboard': ['/dashboard', '/insights'],
  '/transactions': ['/transactions', '/reconcile', '/import', '/rules'],
  '/bills': ['/bills', '/shared-expenses'],
  '/investments': ['/investments', '/securities', '/currencies'],
  '/accounts': ['/accounts', '/institutions', '/reconcile'],
  '/budgets': ['/budgets'],
  '/reports': ['/reports', '/taxes', '/insights'],
  '/settings': ['/settings'],
};

/** A link the strip can draw: its route and its `navigation` label key. */
export interface MoneySectionLink {
  href: string;
  labelKey: string;
}

export interface MoneySectionInput {
  pathname: string;
  /** Top-level tabs this session can reach (`useVisibleNavLinks().visibleNavLinks`). */
  navLinks: readonly MoneySectionLink[];
  /** Each dropdown's reachable entries, in menu order. */
  groups: readonly (readonly MoneySectionLink[])[];
  /** Whether this session may reconcile: `moneyCanReconcile`. */
  canReconcile: boolean;
}

/**
 * Whether Reconcile is one of this session's pages. No tab or menu carries
 * it, so nothing above says; the server refuses a delegate there, so the
 * strip and the Common Tasks rail both ask this one rule.
 */
export function moneyCanReconcile(
  isDelegateView: boolean,
  navLinks: readonly MoneySectionLink[],
): boolean {
  return !isDelegateView && navLinks.some((l) => l.href === '/transactions');
}

/** Routes outside the arrays whose label is a `navigation` key of their own. */
const FIXED_LABELS: Readonly<Record<string, string>> = {
  '/dashboard': 'home',
  '/settings': 'settings',
};

/**
 * The strip's links for `pathname`, or an empty list when no section claims
 * the page (the strip is then drawn bare, as Money's was on a page without
 * sub-pages).
 */
export function moneySectionLinks({
  pathname,
  navLinks,
  groups,
  canReconcile,
}: MoneySectionInput): MoneySectionLink[] {
  const reachable = new Map<string, string>(Object.entries(FIXED_LABELS));
  if (canReconcile) reachable.set('/reconcile', 'reconcile');
  for (const link of navLinks) reachable.set(link.href, link.labelKey);
  for (const group of groups) {
    for (const link of group) reachable.set(link.href, link.labelKey);
  }
  const toLinks = (hrefs: readonly string[]): MoneySectionLink[] =>
    hrefs
      .filter((href) => reachable.has(href))
      .map((href) => ({ href, labelKey: reachable.get(href)! }));

  const tabHrefs = ['/dashboard', ...navLinks.map((l) => l.href), '/settings'];
  const tab = tabHrefs.find((href) => isNavSectionActive(pathname, href));
  if (tab) return toLinks(MONEY_SECTION_PAGES[tab] ?? [tab]);

  const group = groups.find((g) => g.some((l) => isNavSectionActive(pathname, l.href)));
  if (group) return [...group];

  const listing = Object.values(MONEY_SECTION_PAGES).find((hrefs) =>
    hrefs.some((href) => isNavSectionActive(pathname, href)),
  );
  return listing ? toLinks(listing) : [];
}
