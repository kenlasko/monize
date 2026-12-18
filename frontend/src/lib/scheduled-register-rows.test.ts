import { describe, expect, it } from 'vitest';
import type { Account } from '@/types/account';
import type { AppliedForecastOccurrence } from '@/types/banking-detail';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { TransactionStatus, type Transaction } from '@/types/transaction';
import { walkRunningBalances } from './running-balance';
import {
  isScheduledRowId,
  mergeScheduledRows,
  projectScheduledBalances,
  scheduledOccurrencesOnPage,
  scheduledRowId,
  toScheduledRegisterRow,
} from './scheduled-register-rows';

const TODAY = '2026-12-18';

const occurrence = (
  over: Partial<AppliedForecastOccurrence> = {},
): AppliedForecastOccurrence => ({
  scheduledTransactionId: 'st-1',
  name: 'Rent',
  originalDate: '2026-12-20',
  occurrenceDate: '2026-12-20',
  appliedOn: '2026-12-20',
  overdue: false,
  amount: -200,
  ...over,
});

const posted = (id: string, date: string, amount: number, over: Partial<Transaction> = {}) =>
  ({ id, transactionDate: date, amount, status: TransactionStatus.UNRECONCILED, ...over }) as Transaction;

const account = { id: 'acc-1', userId: 'u-1', currencyCode: 'CAD' } as Account;

describe('scheduledRowId', () => {
  it('names the schedule and the slot, and is told apart from a posted id', () => {
    const id = scheduledRowId(occurrence());
    expect(id).toBe('scheduled:st-1:2026-12-20');
    expect(isScheduledRowId(id)).toBe(true);
    expect(isScheduledRowId('6f1c0d3e-0000-4000-8000-000000000000')).toBe(false);
  });
});

describe('scheduledOccurrencesOnPage', () => {
  const occurrences = [
    occurrence({ occurrenceDate: '2026-12-10', originalDate: '2026-12-10', overdue: true }),
    occurrence({ occurrenceDate: '2026-12-20', originalDate: '2026-12-20' }),
    occurrence({ occurrenceDate: '2027-01-20', originalDate: '2027-01-20' }),
  ];

  it('drops the occurrences outside the date range', () => {
    expect(
      scheduledOccurrencesOnPage(occurrences, [], 'desc', 1, 1, '2026-12-01', '2026-12-31').map(
        (o) => o.occurrenceDate,
      ),
    ).toEqual(['2026-12-10', '2026-12-20']);
  });

  it('gives the newest page everything newer than its rows, newest-first', () => {
    const page1 = [posted('a', '2026-12-19', -5), posted('b', '2026-12-15', -5)];
    expect(
      scheduledOccurrencesOnPage(occurrences, page1, 'desc', 1, 2, '', '2027-12-31').map(
        (o) => o.occurrenceDate,
      ),
    ).toEqual(['2026-12-20', '2027-01-20']);
    // The older page holds the overdue one, which falls inside its span.
    const page2 = [posted('c', '2026-12-12', -5), posted('d', '2026-12-01', -5)];
    expect(
      scheduledOccurrencesOnPage(occurrences, page2, 'desc', 2, 2, '', '2027-12-31').map(
        (o) => o.occurrenceDate,
      ),
    ).toEqual(['2026-12-10']);
  });

  it('gives the last page the newest occurrences oldest-first', () => {
    const page1 = [posted('d', '2026-12-01', -5), posted('c', '2026-12-12', -5)];
    expect(
      scheduledOccurrencesOnPage(occurrences, page1, 'asc', 1, 2, '', '2027-12-31').map(
        (o) => o.occurrenceDate,
      ),
    ).toEqual(['2026-12-10']);
    const page2 = [posted('b', '2026-12-15', -5), posted('a', '2026-12-19', -5)];
    expect(
      scheduledOccurrencesOnPage(occurrences, page2, 'asc', 2, 2, '', '2027-12-31').map(
        (o) => o.occurrenceDate,
      ),
    ).toEqual(['2026-12-20', '2027-01-20']);
  });
});

describe('toScheduledRegisterRow', () => {
  const schedule = {
    id: 'st-1',
    name: 'Rent',
    payeeId: 'p-1',
    payeeName: 'Landlord',
    payee: null,
    categoryId: 'c-1',
    category: { id: 'c-1', name: 'Housing' },
    description: 'Monthly rent',
    isTransfer: false,
    isSplit: false,
  } as unknown as ScheduledTransaction;

  it("draws the schedule's payee and category at the forecast's amount", () => {
    const row = toScheduledRegisterRow(occurrence({ amount: -200 }), schedule, account);
    expect(row.id).toBe('scheduled:st-1:2026-12-20');
    expect(row.transaction).toMatchObject({
      id: row.id,
      accountId: 'acc-1',
      transactionDate: '2026-12-20',
      payeeName: 'Landlord',
      categoryId: 'c-1',
      description: 'Monthly rent',
      amount: -200,
      currencyCode: 'CAD',
      isTransfer: false,
    });
  });

  it("names a schedule it cannot see by the forecast's own name", () => {
    const row = toScheduledRegisterRow(occurrence(), null, account);
    expect(row.transaction.payeeName).toBe('Rent');
    expect(row.transaction.category).toBeNull();
  });

  it("draws no category on a transfer, whose category is the other leg's", () => {
    const row = toScheduledRegisterRow(
      occurrence({ amount: 300 }),
      { ...schedule, isTransfer: true },
      account,
    );
    expect(row.transaction.category).toBeNull();
    expect(row.transaction.amount).toBe(300);
  });
});

describe('mergeScheduledRows', () => {
  const rows = [posted('a', '2026-12-22', -5), posted('b', '2026-12-20', -5), posted('c', '2026-12-10', -5)];
  const s1 = posted('s1', '2026-12-20', -200);
  const s2 = posted('s2', '2026-12-25', -50);

  it('draws a scheduled row above the posted rows of its day, newest-first', () => {
    expect(mergeScheduledRows(rows, [s1, s2], 'desc').map((r) => r.id)).toEqual([
      's2',
      'a',
      's1',
      'b',
      'c',
    ]);
  });

  it('and below them oldest-first', () => {
    expect(mergeScheduledRows([...rows].reverse(), [s1, s2], 'asc').map((r) => r.id)).toEqual([
      'c',
      'b',
      's1',
      'a',
      's2',
    ]);
  });
});

describe('projectScheduledBalances', () => {
  // Newest-first page: a posted future row on 12-22, today's row, an older one.
  const page = [
    posted('future', '2026-12-22', -50),
    posted('today', '2026-12-18', -10),
    posted('past', '2026-12-10', -20),
  ];
  // The ledger after `future` is 920: 1000 - 20 - 10 - 50.
  const ledger = walkRunningBalances(page, 920, 'desc', undefined, 4);

  it('keeps every posted row on or before today at its ledger balance', () => {
    const balances = projectScheduledBalances(
      page,
      ledger,
      [occurrence()],
      'desc',
      TODAY,
      4,
    );
    expect(balances.get('past')).toBe(980);
    expect(balances.get('today')).toBe(970);
  });

  it('carries each occurrence into its own row and every row after it', () => {
    const balances = projectScheduledBalances(
      page,
      ledger,
      [occurrence({ appliedOn: '2026-12-20', amount: -200 })],
      'desc',
      TODAY,
      4,
    );
    // The bill on 12-20 lands on 970.
    expect(balances.get('scheduled:st-1:2026-12-20')).toBe(770);
    // The posted future row after it includes it: 920 - 200.
    expect(balances.get('future')).toBe(720);
  });

  it('counts an overdue occurrence tomorrow and gives its own row no balance', () => {
    const overdue = occurrence({
      originalDate: '2026-12-05',
      occurrenceDate: '2026-12-05',
      appliedOn: '2026-12-19',
      overdue: true,
      amount: -100,
    });
    const balances = projectScheduledBalances(page, ledger, [overdue], 'desc', TODAY, 4);
    expect(balances.has('scheduled:st-1:2026-12-05')).toBe(false);
    expect(balances.get('past')).toBe(980);
    expect(balances.get('today')).toBe(970);
    expect(balances.get('future')).toBe(820);
  });

  it('counts occurrences newer than every posted row from the page seed', () => {
    const balances = projectScheduledBalances(
      page,
      ledger,
      [
        occurrence({ originalDate: '2027-01-20', occurrenceDate: '2027-01-20', appliedOn: '2027-01-20', amount: -200 }),
        occurrence({ scheduledTransactionId: 'st-2', originalDate: '2027-01-25', occurrenceDate: '2027-01-25', appliedOn: '2027-01-25', amount: 1500 }),
      ],
      'desc',
      TODAY,
      4,
    );
    expect(balances.get('scheduled:st-1:2027-01-20')).toBe(720);
    expect(balances.get('scheduled:st-2:2027-01-25')).toBe(2220);
  });

  it('gives the same balances whichever way the page runs', () => {
    const asc = [...page].reverse();
    const ascLedger = walkRunningBalances(asc, 920, 'asc', undefined, 4);
    const occurrences = [occurrence({ amount: -200 })];
    expect(projectScheduledBalances(asc, ascLedger, occurrences, 'asc', TODAY, 4)).toEqual(
      projectScheduledBalances(page, ledger, occurrences, 'desc', TODAY, 4),
    );
  });

  it('stays empty without a ledger seed', () => {
    expect(
      projectScheduledBalances(page, new Map(), [occurrence()], 'desc', TODAY, 4).size,
    ).toBe(0);
  });
});
