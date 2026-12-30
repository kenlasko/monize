import { roundMoney, sumMoney } from '@/lib/format';

/**
 * A category's lines on a payroll bill, and what the room under a yearly
 * maximum leaves of them (docs/specs/payroll-deductions.md decisions 3 and 5).
 */

/** What each of a bill's lines for a ruled category comes to on one occurrence, in the bill's order, by category id. */
export type PayrollOccurrenceLines = Record<string, number[]>;

interface BillLine {
  categoryId?: string | null;
  transferAccountId?: string | null;
  investmentAction?: string | null;
  amount: number;
}

/** The category's own lines, in order; a transfer or an investment that carries it is no deduction. */
export function categoryLineAmounts(lines: readonly BillLine[], categoryId: string): number[] {
  return lines
    .filter((line) => line.categoryId === categoryId && !line.transferAccountId && !line.investmentAction)
    .map((line) => Number(line.amount));
}

/** What a category's lines deduct together, a refund among them taken off; `null` when none deducts. */
export function deductedByLines(amounts: readonly number[]): number | null {
  return amounts.some((amount) => amount < 0) ? Math.max(0, -sumMoney([...amounts])) : null;
}

/** What the category's transfer lines add up to: never capped, but the year-to-date counts them. */
export function categoryTransferTotal(lines: readonly BillLine[], categoryId: string): number {
  return sumMoney(
    lines.filter((line) => line.categoryId === categoryId && line.transferAccountId).map((line) => Number(line.amount)),
  );
}

/**
 * The lines as the room lets them post, each in its own place: refunds first,
 * which stay and give their amount back, then the largest deduction. The
 * posting's own walk (`applyPayrollDeductionCaps`), which no line order
 * decides: a bill's lines are stored without one.
 */
export function capDeductionLines(amounts: readonly number[], room: number, decimals: number): number[] {
  let left = room;
  const capped = new Map<number, number>();
  const walk = amounts
    .map((amount, index) => ({ amount, index }))
    .sort((a, b) => Number(b.amount > 0) - Number(a.amount > 0) || a.amount - b.amount);
  for (const { amount, index } of walk) {
    const taken = roundMoney(amount < 0 ? Math.min(-amount, Math.max(0, left)) : -amount, decimals);
    left = roundMoney(left - taken, decimals);
    capped.set(index, 0 - taken);
  }
  return amounts.map((amount, index) => capped.get(index) ?? amount);
}
