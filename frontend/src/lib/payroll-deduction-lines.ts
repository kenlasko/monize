import { moneyDecimalsForCurrency, roundMoney, sumMoney } from '@/lib/format';

/**
 * A category's lines on a payroll bill, and what the room under a yearly
 * maximum leaves of them (docs/specs/payroll-deductions.md decisions 3 and 5).
 */

/**
 * What each of a bill's lines for a ruled category comes to on one occurrence,
 * by the line's id: another read of the bill may return its lines in another order.
 */
export type PayrollOccurrenceLines = Record<string, number>;

interface BillLine {
  id?: string;
  categoryId?: string | null;
  transferAccountId?: string | null;
  transferAccount?: { currencyCode: string } | null;
  investmentAction?: string | null;
  amount: number;
}

/** The category's own lines; a transfer or an investment that carries it is no deduction. */
export function categoryLines(lines: readonly BillLine[], categoryId: string): { id?: string; amount: number }[] {
  return lines
    .filter((line) => line.categoryId === categoryId && !line.transferAccountId && !line.investmentAction)
    .map((line) => ({ id: line.id, amount: Number(line.amount) }));
}

/** What a category's lines deduct together, a refund among them taken off; `null` when none deducts. */
export function deductedByLines(amounts: readonly number[], decimals: number): number | null {
  return amounts.some((amount) => amount < 0) ? Math.max(0, -sumMoney(amounts, decimals)) : null;
}

/**
 * What the category's transfer lines add to the year-to-date. The row on the
 * other side holds the same category (INV-CATEGORY-002) and cancels the line,
 * except in another currency, which the year-to-date leaves out.
 */
export function categoryTransferTotal(lines: readonly BillLine[], categoryId: string, currency: string): number {
  return sumMoney(
    lines
      .filter((line) => line.categoryId === categoryId && line.transferAccount && line.transferAccount.currencyCode !== currency)
      .map((line) => Number(line.amount)),
    moneyDecimalsForCurrency(currency),
  );
}

/**
 * The lines as the room lets them post, each in its own place: refunds first,
 * which stay and give their amount back, then the largest deduction. The
 * posting's own walk (`applyPayrollDeductionCaps`). A bill's lines are stored
 * without an order, so it decides only between lines of equal amounts.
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
