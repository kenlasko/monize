declare const MOVED_ACCOUNT: unique symbol;

/**
 * An account whose balance or holdings an undo or redo has just recomputed,
 * and so whose net-worth snapshots are recomputed after the commit
 * (INV-CACHE-001). A branded string: `ActionHistoryService.recalculateBalance`
 * and `rebuildHoldings` return one, so a handler reports the accounts it moved
 * from the recompute it ran, and `UndoAfterCommit.movedAccountIds` holds only
 * these. `moved-account.guard.spec.ts` fails a handler that drops one.
 */
export type MovedAccountId = string & { readonly [MOVED_ACCOUNT]: true };

/**
 * Mark an account as moved. For the recomputes themselves, and for an account
 * a helper outside the service moved and reported by id (a rule run's
 * `affectedAccountIds`, a removed leg).
 */
export function movedAccount(accountId: string): MovedAccountId {
  return accountId as MovedAccountId;
}

/** What a handler that moves no balance and no holding reports. */
export const NO_ACCOUNT_MOVED: readonly MovedAccountId[] = [];
