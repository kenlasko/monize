import { describe, it, expect } from 'vitest';
import {
  defaultRealizedGainPeriod,
  groupRealizedGains,
  periodKeyFor,
  periodRange,
} from './realized-gain-groups';
import type { RealizedGainEntry } from '@/types/investment';

const entry = (overrides: Partial<RealizedGainEntry>): RealizedGainEntry =>
  ({
    transactionId: 't',
    transactionDate: '2025-06-15',
    accountId: 'a',
    accountName: null,
    accountCurrencyCode: 'CAD',
    securityId: 's',
    symbol: 'AAPL',
    securityName: 'Apple',
    securityCurrencyCode: 'CAD',
    action: 'SELL',
    quantity: 1,
    price: 1,
    commission: 0,
    proceeds: 0,
    costBasis: 0,
    realizedGain: 0,
    ...overrides,
  }) as RealizedGainEntry;

describe('periodKeyFor', () => {
  it('keys a date by its month or year', () => {
    expect(periodKeyFor('2025-06-15', 'month')).toBe('2025-06');
    expect(periodKeyFor('2025-06-15', 'year')).toBe('2025');
  });
});

describe('defaultRealizedGainPeriod', () => {
  it('stays monthly while the span fits 24 months', () => {
    expect(defaultRealizedGainPeriod([])).toBe('month');
    expect(defaultRealizedGainPeriod(['2024-01-10', '2025-12-31'])).toBe('month');
  });

  it('collapses to years past that, never quarters', () => {
    expect(defaultRealizedGainPeriod(['2024-01-10', '2026-01-01'])).toBe('year');
    expect(defaultRealizedGainPeriod(['2015-01-10', '2025-01-01'])).toBe('year');
  });
});

describe('periodRange', () => {
  it('fills every month between the first and last, across a year end', () => {
    expect(periodRange(['2025-12', '2025-11', '2026-02'], 'month')).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
  });

  it('fills every year, and is empty without keys', () => {
    expect(periodRange(['2023', '2021'], 'year')).toEqual(['2021', '2022', '2023']);
    expect(periodRange([], 'year')).toEqual([]);
  });
});

describe('groupRealizedGains', () => {
  const toDisplay = (e: RealizedGainEntry, field: 'proceeds' | 'costBasis' | 'realizedGain') => e[field];

  it('sums each group exactly, and leaves unknown-cost and unrated sales in the gap', () => {
    const groups = groupRealizedGains(
      [
        entry({ transactionDate: '2025-06-01', proceeds: 1.0007, costBasis: 0, realizedGain: 1.0007 }),
        entry({ transactionDate: '2025-06-20', proceeds: 1.0143, costBasis: 0, realizedGain: 1.0143 }),
        entry({ transactionDate: '2025-06-21', costBasis: null, realizedGain: null }),
        entry({ transactionDate: '2025-07-01', proceeds: 5, costBasis: 4, realizedGain: 1 }),
      ],
      {
        keyOf: (e) => ({ key: periodKeyFor(e.transactionDate, 'month'), name: '' }),
        toDisplay,
        places: 2,
        fallbackCurrency: 'CAD',
      },
    );
    const june = groups.find((g) => g.key === '2025-06')!;
    expect(june.realizedGain).toBe(2.02);
    expect(june.transactionCount).toBe(2);
    expect(june.unknownCount).toBe(1);
    expect(june.gap.excludedCount).toBe(1);
    const july = groups.find((g) => g.key === '2025-07')!;
    expect(july.realizedGain).toBe(1);
    expect(july.gap.excludedCount).toBe(0);
  });

  it('names the currency of a sale with no rate', () => {
    const [group] = groupRealizedGains(
      [entry({ accountCurrencyCode: 'USD', proceeds: 5, costBasis: 4, realizedGain: 1 })],
      {
        keyOf: (e) => ({ key: e.symbol ?? '', name: e.securityName ?? '' }),
        toDisplay: () => null,
        places: 2,
        fallbackCurrency: 'CAD',
      },
    );
    expect(group.name).toBe('Apple');
    expect(group.gap.missingCurrencies).toEqual(['USD']);
    expect(group.transactionCount).toBe(0);
  });
});
