import type { Account } from '@/types/account';
import { reconcileLedgerOf } from '@/components/accounts/AccountRow';

/**
 * Where the register's Reconcile action goes. Narrowed to one account that
 * has a ledger its user may reconcile, the Reconcile screen opens on that
 * account, by the same rule as the Accounts list's Reconcile action (a
 * brokerage has no ledger, a joint account is reconciled by its owner, a
 * closed one is not offered). Otherwise the screen opens with no account
 * chosen.
 */
export function reconcileHrefFor(account: Account | undefined): string {
  if (!account || account.isClosed || account.isJoint) return '/reconcile';
  const ledger = reconcileLedgerOf(account);
  return ledger ? `/reconcile?accountId=${encodeURIComponent(ledger.id)}` : '/reconcile';
}
