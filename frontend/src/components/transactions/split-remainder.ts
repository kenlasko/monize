import {
  awaitsRegisteredPlaces,
  getDecimalPlacesForCurrency,
  MONEY_SCALE,
  roundMoney,
  sumMoney,
} from '@/lib/format';
import { allocateByWeight } from '@/lib/split-distribution';
import { newClientId } from '@/lib/client-id';
import type { SplitRow } from './split-rows';

/**
 * What the split lines leave unassigned of a transaction's total, at the
 * currency's money precision (`money`, four for fiat, a coin's eight): the
 * rule the server's `validateSplitAmountSum` applies, so `remaining === 0` is
 * exactly "the server accepts the sum".
 */
export function splitRemainder(
  splits: SplitRow[],
  transactionAmount: number,
  money: number,
): { splitsTotal: number; remaining: number } {
  const splitsTotal = sumMoney(splits.map((s) => Number(s.amount) || 0), money);
  const remaining = roundMoney(roundMoney(Number(transactionAmount), money) - splitsTotal, money);
  return { splitsTotal, remaining };
}

/**
 * The places a split line is shown and entered in: the currency's own (cents
 * for EUR, whole yen, a coin's registered places), or the column scale for a
 * coin the registry does not hold yet (`awaitsRegisteredPlaces`), never
 * `Intl`'s guess of two. A share the editor or the dialog computes is a whole
 * number of these units (#3118).
 */
export function splitLinePlaces(currencyCode: string): number {
  return awaitsRegisteredPlaces(currencyCode)
    ? MONEY_SCALE
    : getDecimalPlacesForCurrency(currencyCode);
}

/**
 * Spread `remaining` over the lines in proportion to their current amounts
 * (by magnitude, evenly when every line is zero), each portion a whole number
 * of `places` units by the largest-remainder method (`allocateByWeight`), so
 * the lines then sum to the total exactly at `money`. The split editor's
 * "Distribute proportionally" and the save-time unassigned-amount dialog both
 * use this, so the two can never disagree.
 */
export function distributeRemainderProportionally(
  splits: SplitRow[],
  remaining: number,
  places: number,
  money: number,
): SplitRow[] {
  if (splits.length === 0 || remaining === 0) return splits;
  const portions = allocateByWeight(
    remaining,
    splits.map((s) => Number(s.amount) || 0),
    places,
    money,
  );
  return splits.map((split, index) => ({
    ...split,
    amount: roundMoney((Number(split.amount) || 0) + portions[index], money),
  }));
}

/**
 * The split editor's Add Split row: a category line, its category not yet
 * picked, pre-filled with `remaining`. The save-time dialog never adds one.
 */
export function remainderLine(remaining: number, money: number): SplitRow {
  return {
    id: `temp-${newClientId()}`,
    splitType: 'category',
    categoryId: undefined,
    transferAccountId: undefined,
    amount: roundMoney(remaining, money),
    memo: '',
  };
}
