import { buildForecast, type ForecastPeriod, type ForecastResult, type FutureTransaction } from './forecast';
import { isSpendableAccount } from './spendable-accounts';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

/** An account the forecast takes below zero, in its own currency. */
export interface BelowZeroAccount {
  accountId: string;
  name: string;
  currencyCode: string;
  /** It is below zero already, and nothing due today lifts it. */
  alreadyBelow: boolean;
  /** The first day it ends below zero. */
  date: string;
  /** Its balance on that day, or its balance now when it is below already. */
  balance: number;
  /** The day it is furthest below zero, and its balance then. */
  lowestDate: string;
  lowestBalance: number;
}

export interface BelowZeroForecast {
  /** In the order they go below zero. */
  below: BelowZeroAccount[];
  /**
   * Accounts nothing can be said about, each with the ids of the schedules on
   * it whose amount is not known.
   */
  unchecked: { accountId: string; name: string; causes: string[] }[];
}

/** The schedules a withheld forecast names as having no known amount. */
export function unknownAmountIds(
  result: Pick<ForecastResult, 'unknownEstimates' | 'unknownLoanCredits' | 'crossCurrencyCredits'>,
): string[] {
  return [
    ...(result.unknownEstimates ?? []),
    ...(result.unknownLoanCredits ?? []),
    ...(result.crossCurrencyCredits ?? []),
  ];
}

/**
 * Which spendable accounts end a day of the period below zero. A total over
 * several accounts hides it: one can be overdrawn while the others cover the
 * sum. Each account is asked through the same `buildForecast` its own chart is
 * drawn from, so the sentence and that chart cannot disagree, and it stays in
 * its own currency, so no missing display rate can hide a shortfall.
 */
export function belowZeroForecast(
  accounts: Account[],
  transactions: ScheduledTransaction[],
  period: ForecastPeriod,
  futureTransactions: FutureTransaction[],
  todayYmd: string,
): BelowZeroForecast {
  const below: BelowZeroAccount[] = [];
  const unchecked: BelowZeroForecast['unchecked'] = [];
  for (const account of accounts.filter(isSpendableAccount)) {
    const { id: accountId, name, currencyCode } = account;
    const result = buildForecast(
      accounts, transactions, period, accountId, futureTransactions, undefined, todayYmd,
    );
    const { points } = result;
    if (points.length === 0) {
      unchecked.push({ accountId, name, causes: unknownAmountIds(result) });
      continue;
    }
    const first = points.find((p) => p.balance < 0);
    if (!first) continue;
    const lowest = points.reduce((low, p) => (p.balance < low.balance ? p : low), first);
    // The first point already carries what is due today, so it is not what the
    // account holds now.
    const now = Number(account.currentBalance);
    const alreadyBelow = first === points[0] && now < 0;
    below.push({
      accountId,
      name,
      currencyCode,
      alreadyBelow,
      date: first.date,
      balance: alreadyBelow ? now : first.balance,
      lowestDate: lowest.date,
      lowestBalance: lowest.balance,
    });
  }
  return { below: below.sort((a, b) => a.date.localeCompare(b.date)), unchecked };
}
