import { roundMoney, sumMoney } from '@/lib/format';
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
 * Spread `remaining` over the lines in proportion to their current amounts
 * (by magnitude); the last line absorbs the rounding so the lines then sum
 * exactly. Lines that are all zero share it equally. The split editor's
 * "Distribute proportionally" and the save-time unassigned-amount dialog both
 * use this, so the two can never disagree.
 */
export function distributeRemainderProportionally(
  splits: SplitRow[],
  remaining: number,
  money: number,
): SplitRow[] {
  if (splits.length === 0 || remaining === 0) return splits;

  const lastIndex = splits.length - 1;
  const absTotal = sumMoney(splits.map((s) => Math.abs(Number(s.amount) || 0)), money);

  if (absTotal === 0) {
    const perSplit = roundMoney(remaining / splits.length, money);
    const distributed = roundMoney(perSplit * lastIndex, money);
    const lastPortion = roundMoney(remaining - distributed, money);
    return splits.map((split, index) => {
      const currentAmount = Number(split.amount) || 0;
      const portion = index === lastIndex ? lastPortion : perSplit;
      return { ...split, amount: roundMoney(currentAmount + portion, money) };
    });
  }

  const portions = splits.slice(0, lastIndex).map((split) =>
    roundMoney(remaining * (Math.abs(Number(split.amount) || 0) / absTotal), money),
  );
  const lastPortion = roundMoney(remaining - sumMoney(portions, money), money);
  return splits.map((split, index) => {
    const currentAmount = Number(split.amount) || 0;
    const portion = index === lastIndex ? lastPortion : portions[index];
    return { ...split, amount: roundMoney(currentAmount + portion, money) };
  });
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
