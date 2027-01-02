/**
 * The link a bank sync notification carries to the Bank Sync page, and what the
 * page does with it (docs/specs/bank-sync-notifications.md section 5).
 *
 * The ids come from a URL, so they are only ever looked up among the reader's own
 * connections: nothing is requested with them, and an id that is not there opens
 * the page with a short message.
 */
import { connectionDisplayStatus, rowsAwaitingReview } from '@/lib/bank-sync-account-state';
import type { BankSyncAccount, BankSyncConnection } from '@/types/bank-sync';

/** The query parameters the server writes; mirrors `BANK_SYNC_LINK_PARAMS`. */
export const BANK_SYNC_LINK_PARAMS = ['review', 'reviewConnection', 'account', 'failedConnection'] as const;
export type BankSyncLinkParam = (typeof BANK_SYNC_LINK_PARAMS)[number];

export interface BankSyncLink {
  param: BankSyncLinkParam;
  /** A bank account id for `review` and `account`, else a connection id. */
  id: string;
}

/** What is listed for a connection: its accounts to review, or those whose sync failed. */
export type BankSyncLinkListKind = 'review' | 'failed';

/** Why a link did not do all it asked, as a key of `settings.bankSync.notificationLink`. */
export type BankSyncLinkNotice = 'notFound' | 'nothingToReview' | 'noFailure' | 'inactive';

export interface BankSyncLinkResolution {
  /** The provider to show, or null to leave the page on its own choice. */
  provider: string | null;
  /** The account to bring into view, and whether to open its review. */
  focus: { bankAccountId: string; review: boolean } | null;
  list: { connectionId: string; kind: BankSyncLinkListKind } | null;
  notice: BankSyncLinkNotice | null;
}

export function parseBankSyncLink(params: Pick<URLSearchParams, 'get'>): BankSyncLink | null {
  for (const param of BANK_SYNC_LINK_PARAMS) {
    const id = params.get(param);
    if (id) return { param, id };
  }
  return null;
}

/** The linked accounts of a connection a list of this kind names, as they stand now. */
export function listedBankAccounts(
  connection: BankSyncConnection,
  kind: BankSyncLinkListKind,
): BankSyncAccount[] {
  return connection.accounts.filter(
    (bankAccount) =>
      bankAccount.accountId !== null &&
      (kind === 'review' ? rowsAwaitingReview(bankAccount) > 0 : bankAccount.lastSyncStatus === 'failed'),
  );
}

const asUsual = (notice: BankSyncLinkNotice): BankSyncLinkResolution => ({
  provider: null,
  focus: null,
  list: null,
  notice,
});

export function resolveBankSyncLink(
  link: BankSyncLink,
  connections: readonly BankSyncConnection[],
  now: number,
): BankSyncLinkResolution {
  // A review is a button of an active connection only.
  const active = (connection: BankSyncConnection) => connectionDisplayStatus(connection, now) === 'active';

  if (link.param === 'reviewConnection' || link.param === 'failedConnection') {
    const kind = link.param === 'reviewConnection' ? 'review' : 'failed';
    const connection = connections.find((candidate) => candidate.id === link.id);
    if (!connection) return asUsual('notFound');
    if (listedBankAccounts(connection, kind).length === 0) {
      return asUsual(kind === 'review' ? 'nothingToReview' : 'noFailure');
    }
    return {
      provider: connection.provider,
      focus: null,
      list: { connectionId: connection.id, kind },
      notice: kind === 'review' && !active(connection) ? 'inactive' : null,
    };
  }

  for (const connection of connections) {
    const bankAccount = connection.accounts.find((candidate) => candidate.id === link.id);
    if (!bankAccount || bankAccount.accountId === null) continue;
    const wantsReview = link.param === 'review';
    if (wantsReview && rowsAwaitingReview(bankAccount) === 0) return asUsual('nothingToReview');
    const review = wantsReview && active(connection);
    return {
      provider: connection.provider,
      focus: { bankAccountId: bankAccount.id, review },
      list: null,
      notice: wantsReview && !review ? 'inactive' : null,
    };
  }
  return asUsual('notFound');
}
