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

/**
 * The lines as the room lets them post: each deduction takes what is left of
 * it in turn, and a positive line stays and gives its amount back. The
 * posting's own walk (`applyPayrollDeductionCaps`).
 */
export function capDeductionLines(amounts: readonly number[], room: number, decimals: number): number[] {
  let left = room;
  return amounts.map((amount) => {
    const capped = amount < 0 ? Math.min(-amount, Math.max(0, left)) : -amount;
    left = roundMoney(left - capped, decimals);
    return 0 - roundMoney(capped, decimals);
  });
}
