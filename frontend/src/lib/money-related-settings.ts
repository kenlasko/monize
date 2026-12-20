import { entriesForRoute } from '@/lib/money-route-map';
import { TOOLS_LINKS } from '@/lib/nav-links';
import { SETTINGS_SECTION_IDS } from '@/lib/settings-sections';

/**
 * The Money UI style's "Related settings": the pages that set up what a
 * screen shows (the payees, categories, tags and institutions behind the
 * register; the securities and currencies behind the portfolio) and the
 * Settings sections that shape it, listed in the task pane under the
 * related reports.
 *
 * Each entry is an href: a Tools page (`TOOLS_LINKS`) or a Settings section
 * (`settingsSectionHref`), checked by this file's test. A page under a listed
 * route takes that route's entries, the most specific route winning; a page
 * no route claims lists none, and the pane leaves the section out.
 */
export const MONEY_RELATED_SETTINGS: Readonly<Record<string, readonly string[]>> = {
  '/dashboard': ['/settings#preferences', '/settings#notifications'],
  '/transactions': ['/payees', '/categories', '/tags', '/institutions', '/rules', '/settings/bank-sync'],
  '/reconcile': ['/institutions', '/settings/bank-sync'],
  '/import': ['/rules', '/payees', '/categories', '/email-receipts', '/settings/bank-sync'],
  '/bills': ['/payees', '/categories', '/shared-expenses', '/settings#notifications'],
  '/investments': ['/securities', '/currencies', '/institutions'],
  '/securities': ['/currencies', '/institutions'],
  '/currencies': ['/securities', '/settings#preferences'],
  '/accounts': ['/institutions', '/currencies', '/settings/bank-sync'],
  '/institutions': ['/settings/bank-sync'],
  '/budgets': ['/categories', '/tags', '/settings#notifications'],
  '/categories': ['/payees', '/tags', '/rules'],
  '/payees': ['/categories', '/rules', '/settings#payee-lookup'],
  '/tags': ['/categories', '/rules'],
  '/rules': ['/payees', '/categories', '/tags'],
  '/reports': ['/categories', '/payees', '/tags'],
  '/taxes': ['/categories'],
  '/insights': ['/settings/ai'],
  '/warranties': ['/settings/documents'],
  '/email-receipts': ['/rules', '/payees'],
};

export type SettingsSection = (typeof SETTINGS_SECTION_IDS)[number];

/** Where a Settings section opens: its own page, or its anchor on `/settings`. */
export function settingsSectionHref(section: SettingsSection): string {
  return 'href' in section ? section.href : `/settings#${section.id}`;
}

const TOOLS_HREFS: ReadonlySet<string> = new Set(TOOLS_LINKS.map((l) => l.href));

/** A related setting resolved to what the pane draws. */
export type MoneyRelatedSetting =
  | { kind: 'page'; href: string }
  | { kind: 'settings'; href: string; section: SettingsSection };

/**
 * The related settings of `pathname`, each resolved to a Tools page or a
 * Settings section. A Tools page wins where a route is both (Email Receipts),
 * as the header menu draws it.
 */
export function moneyRelatedSettings(pathname: string): MoneyRelatedSetting[] {
  return entriesForRoute(MONEY_RELATED_SETTINGS, pathname).flatMap((href): MoneyRelatedSetting[] => {
    if (TOOLS_HREFS.has(href)) return [{ kind: 'page', href }];
    const section = SETTINGS_SECTION_IDS.find((s) => settingsSectionHref(s) === href);
    return section ? [{ kind: 'settings', href, section }] : [];
  });
}
