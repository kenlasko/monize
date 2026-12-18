import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Account } from '@/types/account';
import type {
  LoanOccurrence,
  LoanOccurrencesProjection,
  ScheduledTransaction,
} from '@/types/scheduled-transaction';
import { buildForecast, buildMultiAccountForecast, loanBillIdsForForecast } from './forecast';
import {
  FORECAST_LOAN_OCCURRENCE_COUNT,
  firstUnpricedLoanOccurrence,
  loanLineCredit,
} from './forecast-loan-credit';

const TODAY = '2025-01-15';

const chequing = { id: 'acc-1', name: 'Chequing', currentBalance: 5000, isClosed: false, accountType: 'CHEQUING' } as Account;
const mortgage = { id: 'acc-2', name: 'Mortgage', currentBalance: -1000, isClosed: false, accountType: 'MORTGAGE' } as Account;

/** A monthly mortgage payment of 100: 70 principal to the mortgage, 30 interest. */
const mortgageBill = (over: Partial<ScheduledTransaction> = {}) =>
  ({
    id: 'st-loan',
    name: 'Mortgage Payment',
    accountId: 'acc-1',
    amount: -100,
    frequency: 'MONTHLY',
    nextDueDate: '2025-01-20',
    isActive: true,
    isTransfer: false,
    transferAccountId: null,
    isSplit: true,
    splits: [
      { transferAccountId: null, amount: -30 },
      { transferAccountId: 'acc-2', amount: -70 },
    ],
    endDate: null,
    occurrencesRemaining: null,
    nextOverride: null,
    ...over,
  }) as unknown as ScheduledTransaction;

const row = (originalDate: string, principal: number | null, extraPrincipal: number | null = 0): LoanOccurrence => ({
  originalDate,
  dueDate: originalDate,
  overrideId: null,
  amount: principal === null ? null : 100,
  principal,
  interest: principal === null ? null : 100 - principal,
  extraPrincipal,
  annualRate: 0.05,
  debtBefore: null,
  complete: principal !== null && extraPrincipal !== null,
  missing: principal === null ? { kind: 'rate', date: originalDate } : null,
});

const projection = (
  occurrences: LoanOccurrence[],
  over: Partial<LoanOccurrencesProjection> = {},
): LoanOccurrencesProjection => ({
  scheduledTransactionId: 'st-loan',
  loanAccountId: 'acc-2',
  status: 'priced',
  currencyCode: 'CAD',
  occurrences,
  ...over,
});

const projections = (p: LoanOccurrencesProjection) => new Map([[p.scheduledTransactionId, p]]);

/** The projection the server answers for Jan 20 (cursor), Feb 20 and Mar 20. */
const priced = projection([
  row('2025-01-20', 70),
  row('2025-02-20', 72.5),
  row('2025-03-20', 73, 10),
]);

describe('loanLineCredit', () => {
  it('credits the loan the projected principal plus extra principal, against the bill direction', () => {
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2025-03-20', false, projections(priced))).toEqual({
      kind: 'priced',
      credit: 83,
    });
  });

  it('is unknown without a projection, never the template line', () => {
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2025-02-20', false, new Map())).toEqual({ kind: 'unknown' });
  });

  it('is unknown when the projection cannot state the principal', () => {
    const p = projection([row('2025-01-20', 70), row('2025-02-20', null)]);
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2025-02-20', false, projections(p))).toEqual({ kind: 'unknown' });
  });

  it('keeps the lines for a bill the server does not re-price', () => {
    const p = projection([], { status: 'declined' });
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2025-02-20', false, projections(p))).toEqual({ kind: 'lines' });
  });

  it('keeps the lines an override states for its own occurrence', () => {
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2025-02-20', true, projections(priced))).toEqual({ kind: 'lines' });
  });

  it('checks settlement before applying an override with its own lines', () => {
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2025-04-20', true, new Map())).toEqual({ kind: 'unknown' });
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2025-04-20', true, projections(priced))).toEqual({ kind: 'settled' });
  });

  it('keeps the lines into a loan other than the one the projection prices', () => {
    expect(loanLineCredit(mortgageBill(), 'acc-9', '2025-02-20', false, projections(priced))).toEqual({ kind: 'lines' });
  });

  it('treats a slot after a shorter projection as never posting: the debt is settled', () => {
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2025-04-20', false, projections(priced))).toEqual({ kind: 'settled' });
  });

  it('treats a slot after a full projection as unknown, not settled', () => {
    const rows = Array.from({ length: FORECAST_LOAN_OCCURRENCE_COUNT }, (_, i) =>
      row(`2025-01-${String(i % 28 + 1).padStart(2, '0')}`, 70),
    );
    expect(loanLineCredit(mortgageBill(), 'acc-2', '2030-01-20', false, projections(projection(rows)))).toEqual({
      kind: 'unknown',
    });
  });

  it('names the first occurrence it cannot price', () => {
    const p = projection([row('2025-01-20', 70), row('2025-02-20', null), row('2025-03-20', null)]);
    expect(firstUnpricedLoanOccurrence(p)?.originalDate).toBe('2025-02-20');
    expect(firstUnpricedLoanOccurrence(priced)).toBeNull();
    expect(firstUnpricedLoanOccurrence(undefined)).toBeNull();
  });
});

describe('loanBillIdsForForecast', () => {
  const other = mortgageBill({ id: 'st-other', splits: [{ transferAccountId: 'acc-3', amount: -70 }] as never });
  const rent = mortgageBill({ id: 'st-rent', isSplit: false, splits: [] });
  const paused = mortgageBill({ id: 'st-paused', isActive: false });
  const investment = mortgageBill({ id: 'st-inv', isInvestment: true } as Partial<ScheduledTransaction>);

  it('names the active non-investment bills with a line into a selected loan', () => {
    const bills = [other, rent, paused, investment, mortgageBill()];
    expect(loanBillIdsForForecast(bills, [chequing, mortgage], ['acc-1', 'acc-2'], '90days', TODAY)).toEqual(['st-loan']);
  });

  it('names none when no selected account is a loan', () => {
    expect(loanBillIdsForForecast([mortgageBill()], [chequing, mortgage], ['acc-1'], '90days', TODAY)).toEqual([]);
    expect(loanBillIdsForForecast([mortgageBill()], [chequing, mortgage], [], '90days', TODAY)).toEqual([]);
  });
});

describe('the cash flow forecast of a loan account', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2025, 0, 15));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const balanceOn = (points: { date: string; balance: number }[], date: string) =>
    points.find((p) => p.date === date)?.balance;

  // The reported defect: past the next payment the forecast was withheld,
  // because the browser cannot amortize the loan.
  it('withholds the series past the next payment when no projection is given', () => {
    const result = buildForecast([chequing, mortgage], [mortgageBill()], '90days', 'acc-2', [], undefined, TODAY);
    expect(result.points).toEqual([]);
    expect(result.unknownLoanCredits).toEqual(['st-loan']);
  });

  it('credits each later payment the principal the server projects for it', () => {
    const result = buildForecast(
      [chequing, mortgage], [mortgageBill()], '90days', 'acc-2', [], undefined, TODAY, projections(priced),
    );
    expect(result.unknownLoanCredits).toBeUndefined();
    // Cursor: the template's 70. Then 72.50, then 73 + 10 extra.
    expect(balanceOn(result.points, '2025-01-20')).toBe(-930);
    expect(balanceOn(result.points, '2025-02-20')).toBe(-857.5);
    expect(balanceOn(result.points, '2025-03-20')).toBe(-774.5);
  });

  it('withholds the series when a payment in the window cannot be priced', () => {
    const p = projection([row('2025-01-20', 70), row('2025-02-20', 72.5), row('2025-03-20', null)]);
    const result = buildForecast(
      [chequing, mortgage], [mortgageBill()], '90days', 'acc-2', [], undefined, TODAY, projections(p),
    );
    expect(result.points).toEqual([]);
    expect(result.unknownLoanCredits).toEqual(['st-loan']);
  });

  it('stops crediting once the projection says the debt is settled', () => {
    const p = projection([row('2025-01-20', 70), row('2025-02-20', 72.5)]);
    const result = buildForecast(
      [chequing, mortgage], [mortgageBill()], '90days', 'acc-2', [], undefined, TODAY, projections(p),
    );
    expect(balanceOn(result.points, '2025-02-20')).toBe(-857.5);
    expect(result.points[result.points.length - 1].balance).toBe(-857.5);
  });

  it('does the same on the loan line of a multi-account forecast', () => {
    const result = buildMultiAccountForecast(
      [chequing, mortgage], [mortgageBill()], '90days', ['acc-1', 'acc-2'], [], undefined, TODAY, projections(priced),
    );
    expect(result.unknownLoanCredits).toBeUndefined();
    expect(result.points.find((p) => p.date === '2025-03-20')?.balances['acc-2']).toBe(-774.5);
  });

  it('withholds the multi-account forecast without a projection', () => {
    const result = buildMultiAccountForecast(
      [chequing, mortgage], [mortgageBill()], '90days', ['acc-1', 'acc-2'], [], undefined, TODAY,
    );
    expect(result.points).toEqual([]);
    expect(result.unknownLoanCredits).toEqual(['st-loan']);
  });
});
