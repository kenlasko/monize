import { describe, it, expect } from 'vitest';
import { TOOLS_LINKS } from '@/lib/nav-links';
import { SETTINGS_SECTION_IDS } from '@/lib/settings-sections';
import { isNavSectionActive } from '@/lib/nav-section';
import { MONEY_RELATED_SETTINGS, moneyRelatedSettings, settingsSectionHref } from './money-related-settings';

describe('MONEY_RELATED_SETTINGS', () => {
  it('names only Tools pages and Settings sections, each once, never the page itself', () => {
    const known = new Set([...TOOLS_LINKS.map((l) => l.href), ...SETTINGS_SECTION_IDS.map(settingsSectionHref)]);
    for (const [route, hrefs] of Object.entries(MONEY_RELATED_SETTINGS)) {
      expect(hrefs.filter((href) => !known.has(href)), route).toEqual([]);
      expect(new Set(hrefs).size, route).toBe(hrefs.length);
      expect(hrefs.filter((href) => isNavSectionActive(route, href)), route).toEqual([]);
    }
  });

  it('lists nothing on Settings, which is the settings themselves', () => {
    expect(moneyRelatedSettings('/settings')).toEqual([]);
    expect(moneyRelatedSettings('/settings/bank-sync')).toEqual([]);
  });
});

describe('moneyRelatedSettings', () => {
  it("gives the register its payees, categories, tags and institutions, and bank sync", () => {
    const hrefs = moneyRelatedSettings('/transactions').map((s) => s.href);
    expect(hrefs).toEqual(expect.arrayContaining(['/payees', '/categories', '/tags', '/institutions']));
    expect(moneyRelatedSettings('/transactions').find((s) => s.href === '/settings/bank-sync')).toMatchObject({
      kind: 'settings',
      section: { id: 'bank-sync' },
    });
  });

  it('gives the portfolio its securities, currencies and institutions', () => {
    expect(moneyRelatedSettings('/investments').map((s) => s.href)).toEqual(['/securities', '/currencies', '/institutions']);
  });

  it('resolves a route that is both a Tools page and a Settings section to the page', () => {
    expect(moneyRelatedSettings('/import').find((s) => s.href === '/email-receipts')?.kind).toBe('page');
  });

  it("follows a detail page to its list's entries, and lists none for an unclaimed page", () => {
    expect(moneyRelatedSettings('/accounts/abc')).toEqual(moneyRelatedSettings('/accounts'));
    expect(moneyRelatedSettings('/ai')).toEqual([]);
  });
});
