import { describe, it, expect } from 'vitest';
import { builtInReports } from '@/components/reports/report-definitions';
import { MONEY_RELATED_REPORTS, moneyRelatedReports } from './money-related-reports';

describe('MONEY_RELATED_REPORTS', () => {
  it('names only built-in reports, each once per page', () => {
    const builtIn = new Set(builtInReports.map((report) => report.id));
    for (const [route, ids] of Object.entries(MONEY_RELATED_REPORTS)) {
      expect(ids.filter((id) => !builtIn.has(id)), route).toEqual([]);
      expect(new Set(ids).size, route).toBe(ids.length);
    }
  });

  it('lists nothing on the Reports page, which is the reports themselves', () => {
    expect(Object.keys(MONEY_RELATED_REPORTS).some((route) => route.startsWith('/reports'))).toBe(false);
    expect(moneyRelatedReports('/reports')).toEqual([]);
    expect(moneyRelatedReports('/reports/net-worth')).toEqual([]);
  });
});

describe('moneyRelatedReports', () => {
  it("gives a page its section's reports, and a detail page its list's", () => {
    expect(moneyRelatedReports('/transactions')).toContain('spending-by-category');
    expect(moneyRelatedReports('/accounts/abc')).toEqual(MONEY_RELATED_REPORTS['/accounts']);
    expect(moneyRelatedReports('/payees/abc')).toEqual(MONEY_RELATED_REPORTS['/payees']);
  });

  it('lists none for a page no route claims, and never matches across a word', () => {
    expect(moneyRelatedReports('/settings')).toEqual([]);
    expect(moneyRelatedReports('/accounts-archive')).toEqual([]);
  });
});
