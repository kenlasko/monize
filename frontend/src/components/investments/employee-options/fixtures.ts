import type { EmployeeOptionGrantSummary } from '@/types/employee-options';

/** Spec 9 table E and section 10: 50 options at strike 350, 16 exercised, the stock at 420. */
export function grantSummary(
  overrides: Partial<EmployeeOptionGrantSummary> = {},
): EmployeeOptionGrantSummary {
  return {
    securityId: 'eso-1',
    accountId: 'a1',
    accountName: 'Work Brokerage',
    name: 'ACME 2019 grant',
    symbol: 'ACME ESO',
    currencyCode: 'USD',
    grantDate: '2019-04-16',
    strikePrice: 350,
    expirationDate: '2029-04-16',
    taxKind: 'NSO',
    underlying: { id: 'sec-acme', symbol: 'ACME', name: 'Acme Corp', currencyCode: 'USD' },
    granted: 50,
    vested: 48,
    exercised: 16,
    expired: 0,
    outstanding: 34,
    vestedOutstanding: 32,
    unvested: 2,
    nextVest: { date: '2027-02-16', quantity: 2 },
    underlyingPrice: 420,
    underlyingPriceDate: '2026-12-18',
    vestedIntrinsicValue: 2240,
    unvestedIntrinsicValue: 140,
    valuationComplete: true,
    missingReason: null,
    ...overrides,
  };
}
