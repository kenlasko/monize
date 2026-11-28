import { describe, it, expect } from 'vitest';
import { blankComments } from '@/test/blank-comments';

/**
 * Every report's date range is a calendar period the chevrons step
 * (`docs/specs/report-period-navigation.md`): `useReportPeriod` feeding
 * `DateRangeSelector`'s `periodNav`. A report on `useDateRange` resolves the
 * dashboard's rolling windows instead, so its 1M is the last thirty days while
 * the report beside it shows the calendar month, and it has no chevrons. Two
 * scans: no report imports the rolling hook, and every `DateRangeSelector` in
 * a report is handed a stepper.
 */

const sources = import.meta.glob('/src/components/reports/**/*.{ts,tsx}', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>;

function productionSources(): [string, string][] {
  return Object.entries(sources)
    .filter(([path]) => !/\.test\.tsx?$/.test(path))
    .map(([path, source]) => [path, blankComments(source)]);
}

describe('report period guard', () => {
  it('finds the report sources', () => {
    expect(productionSources().length).toBeGreaterThan(50);
  });

  it('keeps every report off the rolling useDateRange hook', () => {
    const offenders = productionSources()
      .filter(([, source]) => /from ['"]@\/hooks\/useDateRange['"]/.test(source))
      .map(([path]) => path);
    expect(offenders, 'use useReportPeriod (hooks/useReportPeriod.ts) in a report').toEqual([]);
  });

  it('resolves a month-bucketed report month-aligned', () => {
    // These draw one bar or row per calendar month. Without month alignment
    // the rolling current 5Y opens on the 29th, and its first bucket is two
    // days of a month among sixty whole ones.
    const MONTH_BUCKETED = [
      'NetWorthReport',
      'MonthlySpendingTrendReport',
      'IncomeVsExpensesReport',
      'CashFlowReport',
      'DividendIncomeReport',
      'RealizedGainsReport',
      'InvestmentTransactionHistoryReport',
      'BudgetHealthScoreReport',
      'BudgetTrendReport',
      'CategoryPerformanceReport',
      'SavingsRateReport',
      'HealthScoreHistoryReport',
    ];
    const byName = new Map(
      productionSources().map(([path, source]) => [path.split('/').pop()!.replace(/\.tsx$/, ''), source]),
    );
    const offenders = MONTH_BUCKETED.filter(
      (name) => !/useReportPeriod\(\{[^}]*alignment:\s*['"]month['"]/.test(byName.get(name) ?? ''),
    );
    expect(offenders, "pass alignment: 'month' to useReportPeriod").toEqual([]);
  });

  it('hands every DateRangeSelector in a report a period stepper', () => {
    const offenders: string[] = [];
    let scanned = 0;
    for (const [path, source] of productionSources()) {
      for (const match of source.matchAll(/<DateRangeSelector\b[\s\S]*?\/>/g)) {
        scanned += 1;
        if (!/\bperiodNav=/.test(match[0])) offenders.push(path);
      }
    }
    // The scan is not vacuous: every date-ranged report has one.
    expect(scanned).toBeGreaterThanOrEqual(20);
    expect(offenders, 'pass periodNav from useReportPeriod to DateRangeSelector').toEqual([]);
  });
});
