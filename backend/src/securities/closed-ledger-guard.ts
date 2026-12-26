import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { SHARE_MOVING_ACTIONS } from "./investment-replay.util";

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
 * Each investment account of the user with a digest of the ledger rows its
 * share counts are folded from: which security, what happened, how many, and
 * when, in the order the holdings replay reads them (`INVESTMENT_REPLAY_ORDER`:
 * a purchase before a stock split is not the same as after it). Rows one save
 * wrote share `created_at`, and their ids change when they are written again,
 * so a tie is broken by what the row says. A VOID row counts for nothing, and
 * a dividend or a fee moves no shares.
 */
async function readShareLedgers(
  m: EntityManager,
  userId: string,
  scope: "closed" | "all",
): Promise<Map<string, string>> {
  const rows: Array<{ id: string; ledger: string }> = await m.query(
    `SELECT a.id,
            COALESCE((
              SELECT md5(string_agg(
                       concat_ws('|', it.security_id, it.action,
                                 it.transaction_date, it.quantity),
                       ',' ORDER BY it.security_id, it.transaction_date,
                                    it.created_at, it.action, it.quantity))
                FROM investment_transactions it
               WHERE it.account_id = a.id
                 AND it.security_id IS NOT NULL
                 AND it.action::text = ANY($2::text[])
                 AND it.status != 'VOID'), '') AS ledger
       FROM accounts a
      WHERE a.user_id = $1
        AND a.account_type = 'INVESTMENT'
        AND (a.is_closed = true OR $3::boolean)`,
    [userId, SHARE_MOVING_ACTIONS, scope === "all"],
  );
  return new Map(rows.map((row) => [row.id, row.ledger]));
}

/** Throws when the write moved shares in an account that is closed. */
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
 * `begin` before the write, `verify` after it, in the same transaction, so a
 * refusal rolls the write back. `AccountsService.close` takes the holdings
 * lock, so an account cannot close between the two when `begin` runs after
 * `lockHoldingScope`. A path that reaches its holdings lock only while it
 * writes passes `unlocked`: every account is read, so one closed in between is
 * still compared. Comparing the ledger, rather than refusing every write that
 * names the account, keeps an edit that moves no shares possible (a
 * description, a dividend paid elsewhere, or a split parent whose Brokerage
 * line is rebuilt as it was).
 */
export async function beginClosedLedgerGuard(
  m: EntityManager,
  userId: string,
  options: { readonly unlocked?: boolean } = {},
): Promise<ClosedLedgerGuard> {
  const before = await readShareLedgers(
    m,
    userId,
    options.unlocked ? "all" : "closed",
  );
  return {
    async verify() {
      if (before.size === 0) return;
      const closedNow = await readShareLedgers(m, userId, "closed");
      for (const [accountId, ledger] of closedNow) {
        const was = before.get(accountId);
        if (was !== undefined && was !== ledger) {
          throw closedAccountSharesError();
        }
      }
    },
  };
}
