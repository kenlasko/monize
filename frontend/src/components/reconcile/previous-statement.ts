import type { AccountStatement } from '@/types/account-statement';

/**
 * The statement that closed the period before the one being reconciled: the
 * newest statement dated strictly before `statementDate`. A statement on the
 * same date is the one being reconciled, never its predecessor. Null when the
 * account has no earlier statement. `YYYY-MM-DD` strings order as dates.
 */
export function previousStatementBefore(
  statements: readonly AccountStatement[],
  statementDate: string,
): AccountStatement | null {
  let previous: AccountStatement | null = null;
  for (const statement of statements) {
    if (statement.statementDate >= statementDate) continue;
    if (!previous || statement.statementDate > previous.statementDate) previous = statement;
  }
  return previous;
}
