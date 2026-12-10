/**
 * Loan offset accounts (docs/specs/loan-offset-accounts.md): the money in a
 * loan's linked transaction and savings accounts reduces the balance its
 * interest is charged on. The server prices every scheduled bill this way
 * (`interestBearingDebt` in `backend/src/accounts/dated-offset-balance.util.ts`);
 * the projection below is the same rule.
 */

import type { Account } from '@/types/account';

/** The account types that can be a loan's offset account. */
export const OFFSET_ACCOUNT_TYPES: ReadonlySet<Account['accountType']> = new Set([
  'CHEQUING',
  'SAVINGS',
]);

/** The account types an offset account can reduce the interest of. */
export const OFFSETTABLE_LOAN_TYPES: ReadonlySet<Account['accountType']> = new Set([
  'LOAN',
  'MORTGAGE',
]);

/**
 * The balance a period's interest is charged on: the debt less the offset,
 * never below zero. A negative or absent offset offsets nothing.
 */
export function interestBearingBalance(
  balance: number,
  offsetBalance: number | null | undefined,
): number {
  const offset = offsetBalance != null && offsetBalance > 0 ? offsetBalance : 0;
  return Math.max(0, balance - offset);
}

/**
 * The offset a TODAY-anchored projection charges interest net of: what the
 * loan's offset accounts hold, read from the same server answer the
 * bill-anchored surfaces use, without its bill date or debt. The surface
 * still projects from today's balance; only the interest basis moves.
 */
export async function fetchLoanOffsetBalance(accountId: string): Promise<number> {
  const { scheduledTransactionsApi } = await import('@/lib/scheduled-transactions');
  const answer = await scheduledTransactionsApi.getLoanProjectionAnchor(accountId);
  return answer.offsetBalance ?? 0;
}

/** A today-anchored anchor carrying only the offset (`fetchLoanOffsetBalance`). */
export function offsetOnly(offsetBalance: number): {
  nextDueDate: null;
  debt: null;
  offsetBalance: number;
} {
  return { nextDueDate: null, debt: null, offsetBalance };
}
