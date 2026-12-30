'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { chartSeriesColorAsidePrimary } from '@/lib/chart-colors';
import { buildAccountDropdownOptions } from '@/lib/account-utils';
import { NO_ACCOUNT_ID } from '@/lib/no-account';
import {
  buildForecast,
  loanBillIdsForForecast,
  buildMultiAccountForecast,
  getForecastSummary,
  ForecastPeriod,
  ForecastDataPoint,
  ForecastAccountSeries,
  FutureTransaction,
} from '@/lib/forecast';
import {
  FORECAST_LOAN_OCCURRENCE_COUNT,
  firstUnpricedLoanOccurrence,
  type LoanProjections,
} from '@/lib/forecast-loan-credit';
import { belowZeroForecast, type BelowZeroForecast } from '@/lib/forecast-below-zero';
import { isSpendableAccount } from '@/lib/spendable-accounts';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { createLogger } from '@/lib/logger';
import { useExchangeRates } from '@/hooks/useExchangeRates';
import { LoanOccurrenceMissing, ScheduledTransaction } from '@/types/scheduled-transaction';
import { Account } from '@/types/account';

const logger = createLogger('useCashFlowForecast');

/**
 * The server's loan projections a forecast needs: `idle` when it needs none,
 * `loading` and `failed` while it has none to use (never read as "no loan
 * credit"), `ready` with the answer to the current request.
 */
export type LoanProjectionStatus = 'idle' | 'loading' | 'failed' | 'ready';

const NO_LOAN_PROJECTIONS: LoanProjections = new Map();
const NO_ACCOUNTS: Account[] = [];

/** One account line, as the chart and its tooltip need it. */
export interface CashFlowForecastAccountLine {
  accountId: string;
  name: string;
  color: string;
}

/**
 * A point on screen. `balances` is present only in multi-account mode, where
 * `balance` is the total of those per-account figures.
 */
export type CashFlowForecastPoint = ForecastDataPoint & { balances?: Record<string, number> };

/** Every forecast period, in the order the period switchers offer them. */
export const FORECAST_PERIODS: ForecastPeriod[] = ['week', 'month', '90days', '6months', 'year'];

/** Narrow a stored value to a forecast period, or `null` when it is not one. */
export function asForecastPeriod(value: unknown): ForecastPeriod | null {
  return FORECAST_PERIODS.includes(value as ForecastPeriod) ? (value as ForecastPeriod) : null;
}

/**
 * An account a forecast can be drawn for: open, and neither an asset nor a
 * brokerage account (neither moves on a scheduled cash flow).
 */
export const isForecastAccount = (a: Account): boolean =>
  !a.isClosed && a.accountType !== 'ASSET' && a.accountSubType !== 'INVESTMENT_BROKERAGE';

/** Those accounts in the order the pickers list them. */
export function forecastAccountOptions(accounts: Account[]): { value: string; label: string }[] {
  return buildAccountDropdownOptions(
    accounts,
    isForecastAccount,
    a => a.name,
    // The favourites/rest separator is a disabled row a `<select>` can render
    // and a checkbox list cannot, so drop it here rather than offering a
    // selectable rule.
  )
    .filter(option => !option.disabled)
    .map(option => ({ value: option.value, label: option.label }));
}

interface UseCashFlowForecastArgs {
  accounts: Account[];
  scheduledTransactions: ScheduledTransaction[];
  futureTransactions: FutureTransaction[];
  period: ForecastPeriod;
  /**
   * The selected account ids; empty means every spendable account, as one line.
   * `NO_ACCOUNT_ID` (criteria that match nothing) is none of them.
   */
  accountIds: string[];
}

export interface CashFlowForecast {
  /** The selection in picker order, restricted to accounts still on offer. */
  orderedAccountIds: string[];
  isMultiAccount: boolean;
  /** The account filter matches none of them, which is why there is nothing to draw. */
  matchesNone: boolean;
  /** The currency every figure is in. */
  chartCurrency: string;
  points: CashFlowForecastPoint[];
  accountLines: CashFlowForecastAccountLine[];
  /** Currencies with no rate into `chartCurrency`; non-empty means no forecast. */
  missingCurrencies: string[];
  /** Ids of estimated schedules whose estimate is unknown; non-empty means no forecast. */
  unknownEstimates: string[];
  /** Ids of loan bills whose credit to the loan is unknown after the next occurrence; non-empty means no forecast. */
  unknownLoanCredits: string[];
  /**
   * Why each of `unknownLoanCredits` is unknown: the server's reason for the
   * first occurrence it cannot price, or `null` when it gave none.
   */
  unknownLoanCreditReasons: Record<string, LoanOccurrenceMissing | null>;
  /** The loan projections behind the loan credits; `loading` and `failed` mean no forecast yet. */
  loanProjectionStatus: LoanProjectionStatus;
  /** Ask for the loan projections again after a failure. */
  retryLoanProjections: () => void;
  /** Ids of schedules with a line into an account in another currency; non-empty means no forecast. */
  crossCurrencyCredits: string[];
  summary: ReturnType<typeof getForecastSummary>;
  /** The spendable accounts the period takes below zero, whatever is selected. */
  belowZero: BelowZeroForecast;
  totalForecastedTransactions: number;
}

/**
 * The cash flow forecast for a period and an account selection. Shared by the
 * Bills & Deposits chart and the dashboard widget, so the two surfaces build
 * the same projection from the same inputs and cannot disagree about it.
 */
export function useCashFlowForecast({
  accounts: allAccounts,
  scheduledTransactions,
  futureTransactions,
  period,
  accountIds,
}: UseCashFlowForecastArgs): CashFlowForecast {
  const { convertToDefault, defaultCurrency } = useExchangeRates();
  const today = useFinancialToday();

  const matchesNone = accountIds.includes(NO_ACCOUNT_ID);
  const accounts = matchesNone ? NO_ACCOUNTS : allAccounts;
  const accountOptions = useMemo(() => forecastAccountOptions(accounts), [accounts]);

  /**
   * The selection, in the picker's own order (favourites first, then
   * alphabetical) and restricted to accounts still on offer. That order is what
   * the legend reads and what colours are assigned from, so toggling a checkbox
   * cannot recolour the lines already drawn.
   */
  const orderedAccountIds = useMemo(() => {
    const selected = new Set(accountIds);
    return accountOptions.map(o => o.value).filter(id => selected.has(id));
  }, [accountOptions, accountIds]);

  const isMultiAccount = orderedAccountIds.length > 1;

  // A loan bill's later occurrences credit the loan by the principal the
  // server projects for each (INV-LOAN-009): the browser cannot amortize, so
  // a forecast over a loan account asks for each bill's projection. The
  // payload is kept with the request that produced it, so a late answer for
  // an earlier selection, ledger or attempt is never read as the current one.
  const loanBillIds = useMemo(
    () => loanBillIdsForForecast(scheduledTransactions, accounts, orderedAccountIds, period, today),
    [scheduledTransactions, accounts, orderedAccountIds, period, today],
  );
  // Every input that changes what a projection says is in the key: the bills
  // as they were read (cursor, amount, lines, overrides) and the balance of
  // each loan they pay. A string, so a caller passing a fresh but equal array
  // does not ask again.
  const loanBillKey = useMemo(() => {
    if (loanBillIds.length === 0) return '';
    const bills = loanBillIds.map((id) => {
      const st = scheduledTransactions.find((s) => s.id === id);
      return [id, st?.updatedAt, st?.nextDueDate, st?.amount, st?.splits, st?.futureOverrides, st?.nextOverride];
    });
    const loans = accounts
      .filter((a) => orderedAccountIds.includes(a.id))
      .map((a) => [a.id, a.currentBalance]);
    return JSON.stringify([bills, loans]);
  }, [loanBillIds, scheduledTransactions, accounts, orderedAccountIds]);
  const [loanAttempt, setLoanAttempt] = useState(0);
  const loanBillList = loanBillIds.join(',');
  const loanRequest = useMemo(
    () => (loanBillKey ? { ids: loanBillList.split(','), key: loanBillKey, attempt: loanAttempt } : null),
    [loanBillList, loanBillKey, loanAttempt],
  );
  const [loanAnswer, setLoanAnswer] = useState<{
    request: object;
    projections: LoanProjections | null;
  } | null>(null);

  useEffect(() => {
    if (!loanRequest) return;
    let cancelled = false;
    Promise.all(
      loanRequest.ids.map((id) =>
        scheduledTransactionsApi.getLoanOccurrences(id, FORECAST_LOAN_OCCURRENCE_COUNT),
      ),
    )
      .then((answers) => {
        if (cancelled) return;
        setLoanAnswer({
          request: loanRequest,
          projections: new Map(answers.map((p) => [p.scheduledTransactionId, p])),
        });
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error('Failed to load loan occurrences:', error);
        setLoanAnswer({ request: loanRequest, projections: null });
      });
    return () => {
      cancelled = true;
    };
  }, [loanRequest]);

  const current = loanRequest && loanAnswer?.request === loanRequest ? loanAnswer : null;
  const loanProjectionStatus: LoanProjectionStatus = !loanRequest
    ? 'idle'
    : !current
      ? 'loading'
      : current.projections
        ? 'ready'
        : 'failed';
  const loanProjections = current?.projections ?? NO_LOAN_PROJECTIONS;
  const retryLoanProjections = useCallback(() => setLoanAttempt((n) => n + 1), []);

  // Determine display currency from selected accounts
  const { chartCurrency, needsConversion } = useMemo(() => {
    const selected = new Set(orderedAccountIds);
    const targetAccounts = selected.size === 0
      ? accounts.filter(isSpendableAccount)
      : accounts.filter(a => selected.has(a.id));
    const currencies = new Set(targetAccounts.map(a => a.currencyCode));
    return {
      chartCurrency: currencies.size === 1 ? [...currencies][0] : defaultCurrency,
      needsConversion: currencies.size > 1,
    };
  }, [accounts, orderedAccountIds, defaultCurrency]);

  const forecast = useMemo<{
    points: CashFlowForecastPoint[];
    series: ForecastAccountSeries[];
    missingCurrencies: string[];
    unknownEstimates?: string[];
    unknownLoanCredits?: string[];
    crossCurrencyCredits?: string[];
  }>(() => {
    const convert = needsConversion ? convertToDefault : undefined;
    if (isMultiAccount) {
      return buildMultiAccountForecast(
        accounts, scheduledTransactions, period, orderedAccountIds, futureTransactions,
        convert, today, loanProjections,
      );
    }
    // One account (or none, meaning every spendable one) is a single line, and that
    // line already is the total -- so it keeps the filled-area presentation
    // unchanged.
    const single = buildForecast(
      accounts, scheduledTransactions, period, orderedAccountIds[0] ?? 'all',
      futureTransactions, convert, today, loanProjections,
    );
    return {
      points: single.points as CashFlowForecastPoint[],
      series: [],
      missingCurrencies: single.missingCurrencies,
      unknownEstimates: single.unknownEstimates,
      unknownLoanCredits: single.unknownLoanCredits,
      crossCurrencyCredits: single.crossCurrencyCredits,
    };
  }, [accounts, scheduledTransactions, period, orderedAccountIds, isMultiAccount, futureTransactions, needsConversion, convertToDefault, today, loanProjections]);

  const unknownLoanCredits = useMemo(() => forecast.unknownLoanCredits ?? [], [forecast.unknownLoanCredits]);
  const unknownLoanCreditReasons = useMemo(
    () =>
      Object.fromEntries(
        unknownLoanCredits.map((id) => [id, firstUnpricedLoanOccurrence(loanProjections.get(id))?.missing ?? null]),
      ),
    [unknownLoanCredits, loanProjections],
  );

  const accountLines: CashFlowForecastAccountLine[] = useMemo(
    () => forecast.series.map((s, i) => ({
      accountId: s.accountId,
      name: s.name,
      color: chartSeriesColorAsidePrimary(i),
    })),
    [forecast.series],
  );

  const summary = useMemo(
    () => getForecastSummary(forecast.points, chartCurrency),
    [forecast.points, chartCurrency],
  );

  const belowZero = useMemo(
    () => belowZeroForecast(allAccounts, scheduledTransactions, period, futureTransactions, today),
    [allAccounts, scheduledTransactions, period, futureTransactions, today],
  );

  const totalForecastedTransactions = useMemo(
    () => forecast.points.reduce((sum, dp) => sum + dp.transactions.length, 0),
    [forecast.points],
  );

  return {
    orderedAccountIds,
    isMultiAccount,
    matchesNone,
    chartCurrency,
    points: forecast.points,
    accountLines,
    missingCurrencies: forecast.missingCurrencies,
    unknownEstimates: forecast.unknownEstimates ?? [],
    unknownLoanCredits,
    unknownLoanCreditReasons,
    loanProjectionStatus,
    retryLoanProjections,
    crossCurrencyCredits: forecast.crossCurrencyCredits ?? [],
    summary,
    belowZero,
    totalForecastedTransactions,
  };
}
