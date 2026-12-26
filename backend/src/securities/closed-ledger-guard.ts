import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";

/** The refusal of a write that would change the shares a closed account holds. */
export function closedAccountSharesError(): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.securities.closedAccountShares",
      "This would change the investments held in a closed account. Reopen the account first.",
    ),
  );
}

/**
 * Each closed investment account of the user, with a digest of the ledger rows
 * its share counts are folded from: which security, what happened, how many,
 * and when. VOID rows count for nothing, so they are left out.
 */
async function readClosedLedgers(
  m: EntityManager,
  userId: string,
): Promise<Map<string, string>> {
  const rows: Array<{ id: string; ledger: string }> = await m.query(
    `SELECT a.id,
            COALESCE((
              SELECT md5(string_agg(
                       concat_ws('|', it.security_id, it.action,
                                 it.transaction_date, it.quantity),
                       ',' ORDER BY it.security_id, it.transaction_date,
                                    it.action, it.quantity))
                FROM investment_transactions it
               WHERE it.account_id = a.id
                 AND it.security_id IS NOT NULL
                 AND it.status != 'VOID'), '') AS ledger
       FROM accounts a
      WHERE a.user_id = $1
        AND a.account_type = 'INVESTMENT'
        AND a.is_closed = true`,
    [userId],
  );
  return new Map(rows.map((row) => [row.id, row.ledger]));
}

/** Throws when the write moved shares in an account that was closed. */
export interface ClosedLedgerGuard {
  verify(): Promise<void>;
}

/**
 * Holds a closed account's share counts still, as `updateBalance`'s `openOnly`
 * predicate holds its cash.
 *
 * An account may be closed while it still holds securities, and what it holds
 * keeps counting in net worth, so its share ledger must not move until it is
 * reopened. The cash check alone does not do that: adding, removing, splitting
 * or transferring shares moves no cash, and a trade paid from another account
 * moves only that account's.
 *
 * `begin` before the write, after `lockHoldingScope`; `verify` after it, in the
 * same transaction, so a refusal rolls the write back. `AccountsService.close`
 * takes the same lock, so an account cannot close between the two. Comparing
 * the ledger, rather than refusing every write that names the account, keeps an
 * edit that moves no shares possible (a description, or a split parent whose
 * Brokerage line is rebuilt as it was).
 */
export async function beginClosedLedgerGuard(
  m: EntityManager,
  userId: string,
): Promise<ClosedLedgerGuard> {
  const before = await readClosedLedgers(m, userId);
  return {
    async verify() {
      if (before.size === 0) return;
      const after = await readClosedLedgers(m, userId);
      for (const [accountId, ledger] of before) {
        const now = after.get(accountId);
        if (now !== undefined && now !== ledger) {
          throw closedAccountSharesError();
        }
      }
    },
  };
}
