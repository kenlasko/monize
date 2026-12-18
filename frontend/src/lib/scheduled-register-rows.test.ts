import { describe, expect, it } from 'vitest';
import type { Account } from '@/types/account';
import type { AppliedForecastOccurrence } from '@/types/banking-detail';
import type { Category } from '@/types/category';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { TransactionStatus, type Transaction } from '@/types/transaction';
import { walkRunningBalances } from './running-balance';
import {
  isScheduledRowId,
  mergeScheduledRows,
  registerNarrowed,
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
  categoryId: 'c-1',
  description: 'Monthly rent',
  isSplit: false,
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

describe('registerNarrowed', () => {
  it('reads the account and the tag operator as no narrowing, anything else as narrowing', () => {
    expect(registerNarrowed({ accountIds: ['acc-1'], tagKeyOp: 'and', search: undefined })).toBe(false);
    expect(registerNarrowed({ accountIds: ['acc-1'], amountTo: -0.01 })).toBe(true);
  });
});

describe('scheduledOccurrencesOnPage', () => {
  const occurrences = [
    occurrence({ occurrenceDate: '2026-12-10', originalDate: '2026-12-10', overdue: true }),
    occurrence({ occurrenceDate: '2026-12-20', originalDate: '2026-12-20' }),
    occurrence({ occurrenceDate: '2027-01-20', originalDate: '2027-01-20' }),
  ];
  const dates = (list: AppliedForecastOccurrence[]) => list.map((o) => o.occurrenceDate);

  it('drops the occurrences outside the date range', () => {
    expect(
      dates(scheduledOccurrencesOnPage(occurrences, [], 'desc', true, null, '2026-12-01', '2026-12-31')),
    ).toEqual(['2026-12-10', '2026-12-20']);
  });

  it('lists an occurrence in the gap between two pages once, newest-first', () => {
    // Page 1 ends on 12-12 and page 2 begins on 12-09: the 12-10 bill is in
    // neither page's span, and is drawn at the foot of page 1.
    const page1 = [posted('a', '2026-12-19', -5), posted('b', '2026-12-12', -5)];
    const page2 = [posted('c', '2026-12-09', -5), posted('d', '2026-12-01', -5)];
    expect(dates(scheduledOccurrencesOnPage(occurrences, page1, 'desc', true, '2026-12-09', '', ''))).toEqual([
      '2026-12-10',
      '2026-12-20',
      '2027-01-20',
    ]);
    expect(dates(scheduledOccurrencesOnPage(occurrences, page2, 'desc', false, null, '', ''))).toEqual([]);
  });

  it('lists an occurrence on a day split across two pages once', () => {
    // 12-10 rows end page 1 and begin page 2. Newest-first the bill is drawn
    // above every 12-10 row, so on page 1; oldest-first below them all, so on
    // page 2.
    const desc1 = [posted('a', '2026-12-19', -5), posted('b', '2026-12-10', -5)];
    const desc2 = [posted('c', '2026-12-10', -5), posted('d', '2026-12-01', -5)];
    expect(dates(scheduledOccurrencesOnPage(occurrences, desc1, 'desc', true, '2026-12-10', '', ''))).toContain(
      '2026-12-10',
    );
    expect(dates(scheduledOccurrencesOnPage(occurrences, desc2, 'desc', false, null, '', ''))).toEqual([]);

    const asc1 = [posted('d', '2026-12-01', -5), posted('c', '2026-12-10', -5)];
    const asc2 = [posted('b', '2026-12-10', -5), posted('a', '2026-12-19', -5)];
    expect(dates(scheduledOccurrencesOnPage(occurrences, asc1, 'asc', true, '2026-12-10', '', ''))).toEqual([]);
    expect(dates(scheduledOccurrencesOnPage(occurrences, asc2, 'asc', false, null, '', ''))).toEqual([
      '2026-12-10',
      '2026-12-20',
      '2027-01-20',
    ]);
  });

  it('gives the last page the newest occurrences oldest-first', () => {
    const page1 = [posted('d', '2026-12-01', -5), posted('c', '2026-12-12', -5)];
    expect(dates(scheduledOccurrencesOnPage(occurrences, page1, 'asc', true, '2026-12-15', '', ''))).toEqual([
      '2026-12-10',
    ]);
    const page2 = [posted('b', '2026-12-15', -5), posted('a', '2026-12-19', -5)];
    expect(dates(scheduledOccurrencesOnPage(occurrences, page2, 'asc', false, null, '', ''))).toEqual([
      '2026-12-20',
      '2027-01-20',
    ]);
  });

  it("keeps to its own rows when the next page's start is unknown", () => {
    const page1 = [posted('a', '2026-12-19', -5), posted('b', '2026-12-12', -5)];
    expect(dates(scheduledOccurrencesOnPage(occurrences, page1, 'desc', true, undefined, '', ''))).toEqual([
      '2026-12-20',
      '2027-01-20',
    ]);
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
  const housing = { id: 'c-1', name: 'Housing' } as Category;
  const parking = { id: 'c-2', name: 'Parking' } as Category;
  const categories = new Map([
    ['c-1', housing],
    ['c-2', parking],
  ]);

  it("draws the schedule's payee and category at the forecast's amount", () => {
    const row = toScheduledRegisterRow(occurrence({ amount: -200 }), schedule, account, categories);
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

  it("names a schedule it cannot see by the forecast's own name, with no category, as it may be a transfer", () => {
    const row = toScheduledRegisterRow(occurrence({ categoryId: 'c-1' }), null, account, categories);
    expect(row.transaction.payeeName).toBe('Rent');
    expect(row.transaction.category).toBeNull();
  });

  it("draws no category on a transfer, whose category is the other leg's", () => {
    const row = toScheduledRegisterRow(
      occurrence({ amount: 300 }),
      { ...schedule, isTransfer: true },
      account,
      categories,
    );
    expect(row.transaction.category).toBeNull();
    expect(row.transaction.amount).toBe(300);
  });

  it("draws the occurrence's own category and memo, not the schedule's", () => {
    const row = toScheduledRegisterRow(
      occurrence({ categoryId: 'c-2', description: 'Parking instead' }),
      schedule,
      account,
      categories,
    );
    expect(row.transaction.categoryId).toBe('c-2');
    expect(row.transaction.category).toBe(parking);
    expect(row.transaction.description).toBe('Parking instead');
  });

  it('draws no category on an occurrence split by its override', () => {
    const row = toScheduledRegisterRow(occurrence({ isSplit: true }), schedule, account, categories);
    expect(row.transaction.category).toBeNull();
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

  it("counts an overdue occurrence before the posted rows of the day it lands on, as the chart's point for that day does", () => {
    const tomorrowPage = [
      posted('tomorrow', '2026-12-19', -20),
      posted('today', '2026-12-18', -10),
    ];
    // After `tomorrow` the ledger is 980: 1010 - 10 - 20.
    const tomorrowLedger = walkRunningBalances(tomorrowPage, 980, 'desc', undefined, 4);
    const overdue = occurrence({
      originalDate: '2026-12-15',
      occurrenceDate: '2026-12-15',
      appliedOn: '2026-12-19',
      overdue: true,
      amount: -100,
    });
    const balances = projectScheduledBalances(tomorrowPage, tomorrowLedger, [overdue], 'desc', TODAY, 4);
    expect(balances.get('today')).toBe(1000);
    expect(balances.get('tomorrow')).toBe(880);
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

  it("gives a page with no posted rows the forecast's own balances", () => {
    // A range that starts tomorrow, with nothing posted in it. The forecast:
    // 1000 today, a posted -30 on 12-19 outside the range, then two bills on
    // 12-20 and one on 01-20.
    const points = [
      { date: '2026-12-18', balance: 1000 },
      { date: '2026-12-19', balance: 970 },
      { date: '2026-12-20', balance: 720 },
      { date: '2027-01-20', balance: 520 },
    ];
    const balances = projectScheduledBalances(
      [],
      new Map(),
      [
        occurrence({ amount: -200 }),
        occurrence({ scheduledTransactionId: 'st-2', amount: -50 }),
        occurrence({ originalDate: '2027-01-20', occurrenceDate: '2027-01-20', appliedOn: '2027-01-20', amount: -200 }),
      ],
      'desc',
      TODAY,
      4,
      undefined,
      points,
    );
    expect(balances.get('scheduled:st-1:2026-12-20')).toBe(770);
    expect(balances.get('scheduled:st-2:2026-12-20')).toBe(720);
    expect(balances.get('scheduled:st-1:2027-01-20')).toBe(520);
  });

  it('stays empty on a page with no posted rows and no forecast points', () => {
    expect(projectScheduledBalances([], new Map(), [occurrence()], 'desc', TODAY, 4).size).toBe(0);
  });

  it('stays empty without a ledger seed', () => {
    expect(
      projectScheduledBalances(page, new Map(), [occurrence()], 'desc', TODAY, 4).size,
    ).toBe(0);
  });
});
