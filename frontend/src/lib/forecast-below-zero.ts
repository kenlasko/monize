import { buildForecast, type ForecastPeriod, type FutureTransaction } from './forecast';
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
  /** The first day it ends below zero, and its balance then. */
  date: string;
  balance: number;
  /** The day it is furthest below zero, and its balance then. */
  lowestDate: string;
  lowestBalance: number;
}

export interface BelowZeroForecast {
  /** In the order they go below zero. */
  below: BelowZeroAccount[];
  /** Accounts nothing can be said about: a payment on them has no known amount. */
  unchecked: { accountId: string; name: string }[];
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
    const { points } = buildForecast(
      accounts, transactions, period, accountId, futureTransactions, undefined, todayYmd,
    );
    if (points.length === 0) {
      unchecked.push({ accountId, name });
      continue;
    }
    const first = points.find((p) => p.balance < 0);
    if (!first) continue;
    const lowest = points.reduce((low, p) => (p.balance < low.balance ? p : low), first);
    below.push({
      accountId,
      name,
      currencyCode,
      alreadyBelow: first === points[0] && Number(account.currentBalance) < 0,
      date: first.date,
      balance: first.balance,
      lowestDate: lowest.date,
      lowestBalance: lowest.balance,
    });
  }
  return { below: below.sort((a, b) => a.date.localeCompare(b.date)), unchecked };
}
