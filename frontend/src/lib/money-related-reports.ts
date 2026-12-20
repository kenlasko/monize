import { isNavSectionActive } from '@/lib/nav-section';

/**
 * The Money UI style's "Related reports": the reports Microsoft Money listed
 * in its left pane beside a screen, here the built-in reports that read what
 * the page shows. Each id is a built-in report's (`builtInReports` in
 * `components/reports/report-definitions.tsx`, checked by this file's test)
 * and opens at `/reports/<id>`.
 *
 * A page under a listed route takes that route's reports, the most specific
 * route winning (`/accounts/<id>` is Accounts; `/reports` lists none, since
 * the page is the reports themselves). A page no route claims lists none, and
 * the pane leaves the section out.
 */
export const MONEY_RELATED_REPORTS: Readonly<Record<string, readonly string[]>> = {
  '/dashboard': ['net-worth', 'income-vs-expenses', 'spending-by-category', 'cash-flow'],
  '/transactions': [
    'spending-by-category',
    'spending-by-payee',
    'income-vs-expenses',
    'monthly-spending-trend',
    'uncategorized-transactions',
    'duplicate-transactions',
  ],
  '/reconcile': ['account-balances', 'uncategorized-transactions', 'duplicate-transactions'],
  '/import': ['uncategorized-transactions', 'duplicate-transactions'],
  '/rules': ['uncategorized-transactions', 'spending-by-category'],
  '/bills': ['upcoming-bills', 'bill-payment-history', 'recurring-expenses', 'cash-flow'],
  '/investments': [
    'investment-performance',
    'portfolio-value',
    'dividend-income',
    'realized-gains',
    'sector-weightings',
    'security-type-allocation',
  ],
  '/securities': ['security-performance', 'investment-transactions', 'dividend-yield-growth'],
  '/currencies': ['currency-exposure', 'foreign-currency-fees'],
  '/accounts': ['account-balances', 'net-worth', 'credit-utilization', 'debt-payoff-timeline', 'loan-amortization'],
  '/institutions': ['account-balances', 'net-worth'],
  '/budgets': ['budget-vs-actual', 'budget-health-score', 'budget-trend', 'category-performance', 'savings-rate'],
  '/categories': ['spending-by-category', 'monthly-category-breakdown', 'year-over-year'],
  '/payees': ['spending-by-payee', 'recurring-expenses'],
  '/tags': ['spending-by-category', 'income-vs-expenses'],
  '/taxes': ['tax-summary', 'payroll-deductions', 'realized-gains'],
  '/insights': ['spending-anomalies', 'recurring-expenses', 'monthly-comparison', 'weekend-weekday-spending'],
};

/** The built-in report ids related to `pathname`, in the order they are listed. */
export function moneyRelatedReports(pathname: string): readonly string[] {
  const route = Object.keys(MONEY_RELATED_REPORTS)
    .filter((href) => isNavSectionActive(pathname, href))
    .sort((a, b) => b.length - a.length)[0];
  return route ? MONEY_RELATED_REPORTS[route] : [];
}
