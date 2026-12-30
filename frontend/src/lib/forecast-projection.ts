import {
  buildForecast,
  buildMultiAccountForecast,
  type ForecastAccountSeries,
  type ForecastDataPoint,
  type ForecastPeriod,
  type FutureTransaction,
} from '@/lib/forecast';
import type { LoanProjections } from '@/lib/forecast-loan-credit';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

/**
 * A point on screen. `balances` is present only in multi-account mode, where
 * `balance` is the total of those per-account figures.
 */
export type CashFlowForecastPoint = ForecastDataPoint & { balances?: Record<string, number> };

/** Everything a forecast is built from but the schedules. */
export interface ForecastProjectionInputs {
  accounts: Account[];
  /** The selected accounts; empty means every spendable one, as one line. */
  accountIds: string[];
  period: ForecastPeriod;
  futureTransactions: FutureTransaction[];
  /** Set when the accounts hold several currencies. */
  convert: ((amount: number, currencyCode: string) => number | null) | undefined;
  today: string;
  loanProjections: LoanProjections;
}

/** The line, or what is not known. Any named gap means there are no points. */
export interface ForecastProjection {
  points: CashFlowForecastPoint[];
  series: ForecastAccountSeries[];
  missingCurrencies: string[];
  unknownEstimates: string[];
  unknownLoanCredits: string[];
  crossCurrencyCredits: string[];
}

/**
 * The forecast of `schedules`. The baseline and a What If scenario are both
 * drawn from this one call, so they differ in their schedules and in nothing
 * else (INV-WHATIF-001).
 */
export function projectForecast(
  inputs: ForecastProjectionInputs,
  schedules: ScheduledTransaction[],
): ForecastProjection {
  const { accounts, accountIds, period, futureTransactions, convert, today, loanProjections } = inputs;
  // One account (or none, meaning every spendable one) is a single line, and that
  // line already is the total -- so it keeps the filled-area presentation
  // unchanged.
  const result =
    accountIds.length > 1
      ? buildMultiAccountForecast(
          accounts, schedules, period, accountIds, futureTransactions, convert, today, loanProjections,
        )
      : {
          ...buildForecast(
            accounts, schedules, period, accountIds[0] ?? 'all', futureTransactions, convert, today, loanProjections,
          ),
          series: [],
        };
  return {
    points: result.points,
    series: result.series,
    missingCurrencies: result.missingCurrencies,
    unknownEstimates: result.unknownEstimates ?? [],
    unknownLoanCredits: result.unknownLoanCredits ?? [],
    crossCurrencyCredits: result.crossCurrencyCredits ?? [],
  };
}
