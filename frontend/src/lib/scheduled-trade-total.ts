import { roundMoney } from '@/lib/format';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

/**
 * The Total of a scheduled trade, in its security's currency, that moves its
 * cash account by `cash`: what a What If amount is in the trade's own editor.
 * `null` while the rate between the two is not known, so nothing is filled in.
 */
export function tradeTotalFromCash(schedule: ScheduledTransaction, cash: number): number | null {
  const rate = schedule.investmentForecastExchangeRate;
  return rate == null || !(rate > 0) ? null : roundMoney(Math.abs(cash) / rate);
}
