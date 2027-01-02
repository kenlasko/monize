/**
 * What a bank account and its connection show on the Bank Sync page, decided
 * once: the account row, the list a notification opens and the link resolver
 * all ask these.
 */
import type { BankSyncAccount, BankSyncConnection, BankSyncConnectionStatus } from '@/types/bank-sync';

/**
 * How many rows of a linked account wait for a decision. A blocked account says
 * its first import instead: nothing syncs until that preview is confirmed, and
 * it shows the rows too.
 */
export function rowsAwaitingReview(bankAccount: BankSyncAccount): number {
  return bankAccount.accountId === null || bankAccount.needsPreview
    ? 0
    : (bankAccount.waitingRowCount ?? bankAccount.heldDuplicateCount ?? 0);
}

/**
 * A connection whose consent has passed reads as expired before the server has
 * marked the row. SimpleFIN has no consent that ends.
 */
export function connectionDisplayStatus(
  connection: Pick<BankSyncConnection, 'provider' | 'status' | 'validUntil'>,
  now: number,
): BankSyncConnectionStatus {
  const validUntil = connection.validUntil ? Date.parse(connection.validUntil) : NaN;
  const pastDue = connection.provider !== 'simplefin' && Number.isFinite(validUntil) && validUntil <= now;
  return connection.status === 'active' && pastDue ? 'expired' : connection.status;
}

/** The title of an account's row: the bank's label, else its type, else its masked number. */
export function bankAccountName(
  bankAccount: Pick<BankSyncAccount, 'displayName' | 'identifierMasked'>,
  typeLabel: string | null,
  unnamed: string,
): string {
  return bankAccount.displayName || typeLabel || bankAccount.identifierMasked || unnamed;
}
