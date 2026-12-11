import { describe, it, expect } from 'vitest';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import {
  autoPostState,
  DEFAULT_BILLS_SORT,
  nextBillsSort,
  resolveBillsSort,
  scheduledCategoryText,
  sortBills,
  type BillsSort,
  type BillsSortContext,
  type BillsSortField,
} from './bills-sort';

const bill = (over: Partial<ScheduledTransaction>): ScheduledTransaction =>
  ({
    id: over.name ?? 'x',
    name: 'Bill',
    amount: -10,
    currencyCode: 'CAD',
    effectiveAmount: over.amount ?? -10,
    effectiveCurrencyCode: over.currencyCode ?? 'CAD',
    nextDueDate: '2026-12-20',
    nextOverride: null,
    lastPostedDate: null,
    isActive: true,
    autoPost: false,
    isTransfer: false,
    isSplit: false,
    isInvestment: false,
    account: { name: 'Checking' },
    category: null,
    ...over,
  }) as unknown as ScheduledTransaction;

const USD_TO_CAD = 1.4;
const context: BillsSortContext = {
  convertToDefault: (amount, from) =>
    from === 'CAD' ? amount : from === 'USD' ? amount * USD_TO_CAD : null,
  categoryText: (st) => st.category?.name ?? null,
};
const by = (field: BillsSortField, direction: 'asc' | 'desc' = 'asc'): BillsSort => ({
  field,
  direction,
});
const names = (rows: ScheduledTransaction[]) => rows.map((r) => r.name);

describe('resolveBillsSort', () => {
  it('keeps a valid sort', () => {
    expect(resolveBillsSort(by('lastPaid', 'desc'))).toEqual(by('lastPaid', 'desc'));
  });

  it('falls back to next due ascending for a stale or hand-edited value', () => {
    expect(DEFAULT_BILLS_SORT).toEqual(by('schedule'));
    expect(resolveBillsSort({ field: 'payee' as BillsSortField, direction: 'asc' })).toEqual(
      DEFAULT_BILLS_SORT,
    );
    expect(resolveBillsSort({ field: 'name', direction: 'up' as 'asc' })).toEqual(DEFAULT_BILLS_SORT);
    expect(resolveBillsSort(null)).toEqual(DEFAULT_BILLS_SORT);
  });
});

describe('nextBillsSort', () => {
  it('flips the column in force and starts any other ascending', () => {
    expect(nextBillsSort(by('name'), 'name')).toEqual(by('name', 'desc'));
    expect(nextBillsSort(by('name', 'desc'), 'name')).toEqual(by('name'));
    expect(nextBillsSort(by('name', 'desc'), 'lastPaid')).toEqual(by('lastPaid'));
  });
});

describe('sortBills', () => {
  it('sorts by Last Paid with a schedule that never posted last in either direction', () => {
    const rows = [
      bill({ name: 'Never', lastPostedDate: null }),
      bill({ name: 'Nov', lastPostedDate: '2026-11-15' }),
      bill({ name: 'Oct', lastPostedDate: '2026-10-01' }),
    ];
    expect(names(sortBills(rows, by('lastPaid'), context))).toEqual(['Oct', 'Nov', 'Never']);
    expect(names(sortBills(rows, by('lastPaid', 'desc'), context))).toEqual(['Nov', 'Oct', 'Never']);
  });

  it('sorts by the date the next occurrence falls on, an override moving it', () => {
    const rows = [
      bill({ name: 'Moved', nextDueDate: '2026-12-01', nextOverride: { overrideDate: '2026-12-30' } as never }),
      bill({ name: 'Mid', nextDueDate: '2026-12-15' }),
    ];
    expect(names(sortBills(rows, by('schedule'), context))).toEqual(['Mid', 'Moved']);
  });

  it('compares amounts in the default currency, an unconvertible one last', () => {
    const rows = [
      bill({ name: 'CAD 120', amount: -120, currencyCode: 'CAD' }),
      bill({ name: 'USD 100', amount: -100, currencyCode: 'USD' }),
      bill({ name: 'EUR 5', amount: -5, currencyCode: 'EUR' }),
      bill({ name: 'Deposit', amount: 50, currencyCode: 'CAD' }),
    ];
    // USD 100 is CAD 140, so it is the larger bill despite the smaller number.
    expect(names(sortBills(rows, by('amount'), context))).toEqual([
      'USD 100',
      'CAD 120',
      'Deposit',
      'EUR 5',
    ]);
    expect(names(sortBills(rows, by('amount', 'desc'), context))).toEqual([
      'Deposit',
      'CAD 120',
      'USD 100',
      'EUR 5',
    ]);
  });

  it('puts an amount the server could not price last', () => {
    const rows = [bill({ name: 'Unknown', effectiveAmount: null }), bill({ name: 'Known' })];
    expect(names(sortBills(rows, by('amount', 'desc'), context))).toEqual(['Known', 'Unknown']);
  });

  it('sorts by name, account and category text, case-insensitively', () => {
    const rows = [
      bill({ name: 'b', account: { name: 'Visa' } as never, category: { name: 'Utilities' } as never }),
      bill({ name: 'A', account: { name: 'checking' } as never, category: null }),
    ];
    expect(names(sortBills(rows, by('name'), context))).toEqual(['A', 'b']);
    expect(names(sortBills(rows, by('account'), context))).toEqual(['A', 'b']);
    expect(names(sortBills(rows, by('category', 'desc'), context))).toEqual(['b', 'A']);
  });

  it('ranks Auto-Post from posted by hand to posted automatically', () => {
    const rows = [
      bill({ name: 'On', autoPost: true }),
      bill({ name: 'Off' }),
      bill({ name: 'NextOn', nextOccurrenceAutoPosts: true }),
      bill({ name: 'NextOff', autoPost: true, nextOccurrenceAutoPosts: false }),
    ];
    expect(names(sortBills(rows, by('autoPost'), context))).toEqual(['Off', 'NextOff', 'NextOn', 'On']);
  });

  it('breaks a tie by the next due date, then the name, and leaves its input alone', () => {
    const rows = [
      bill({ name: 'Late', nextDueDate: '2026-12-30' }),
      bill({ name: 'Zed', nextDueDate: '2026-12-01' }),
      bill({ name: 'Abe', nextDueDate: '2026-12-01' }),
    ];
    const before = names(rows);
    expect(names(sortBills(rows, by('lastPaid'), context))).toEqual(['Abe', 'Zed', 'Late']);
    expect(names(rows)).toEqual(before);
  });
});

describe('autoPostState', () => {
  it('reads an estimated schedule as off, whatever autoPost says', () => {
    expect(autoPostState(bill({ autoPost: true, amountIsEstimated: true, nextOccurrenceAutoPosts: false }))).toBe('off');
  });

  it('shows an inactive schedule its own setting', () => {
    expect(autoPostState(bill({ isActive: false, nextOccurrenceAutoPosts: true }))).toBe('off');
  });
});

describe('scheduledCategoryText', () => {
  const words = { investment: 'Investment', transfer: 'Transfer', split: (n: number) => `Split (${n})` };

  it('names what the Category cell shows', () => {
    expect(scheduledCategoryText(bill({ category: { name: 'Child' } as never }), words, 'Parent: Child')).toBe(
      'Parent: Child',
    );
    expect(scheduledCategoryText(bill({ category: { name: 'Child' } as never }), words, null)).toBe('Child');
    expect(scheduledCategoryText(bill({ isTransfer: true }), words, null)).toBe('Transfer');
    expect(scheduledCategoryText(bill({ isSplit: true, splits: [{}, {}] as never }), words, null)).toBe('Split (2)');
    expect(
      scheduledCategoryText(
        bill({ isInvestment: true, investmentAction: 'BUY' as never, investmentSecurity: { symbol: 'XEQT' } as never }),
        words,
        null,
      ),
    ).toBe('BUY: XEQT');
    expect(scheduledCategoryText(bill({ isInvestment: true }), words, null)).toBe('Investment');
    expect(scheduledCategoryText(bill({}), words, null)).toBeNull();
  });
});
