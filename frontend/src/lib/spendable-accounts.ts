import type { Account, AccountType } from '@/types/account';

/** The account types bills and loan payments are paid from. */
export const SPENDABLE_ACCOUNT_TYPES: ReadonlySet<AccountType> = new Set<AccountType>(['CHEQUING', 'SAVINGS', 'CASH']);

/**
 * Whether bills can be paid out of this account: an open chequing, savings or
 * cash account. Never what is owed (a card, a loan), what is invested (an
 * investment account's cash included), what is owned, or the private account a
 * shared expense group settles through, which holds no money.
 */
export function isSpendableAccount(
  account: Pick<Account, 'accountType' | 'isClosed' | 'managedPurpose'>,
): boolean {
  return !account.isClosed && !account.managedPurpose && SPENDABLE_ACCOUNT_TYPES.has(account.accountType);
}
