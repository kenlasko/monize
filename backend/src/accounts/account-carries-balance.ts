import { HELD_QUANTITY_THRESHOLD } from "../securities/investment-replay.util";
import type { Account } from "./entities/account.entity";

/**
 * Whether an account's balance still counts: the account is open, or it was
 * closed with money left in it.
 *
 * A non-zero balance does not stop a close, and the balance it leaves behind
 * is still the user's (an amount still owed on a closed card, cash left in a
 * closed account). Net worth already keeps every account through its monthly
 * snapshots, so a surface that sums or converts balances keeps a closed
 * account with a balance in scope too. A closed account at zero adds nothing,
 * so it stays out. `close()` refuses a future-dated row, so `current_balance`
 * is final once an account is closed (A26-M12).
 *
 * This reads the ledger balance alone. A brokerage's is always zero and its
 * worth is its holdings, so a surface that values accounts asks
 * `accountCarriesBalanceSql` or `loadValuedInvestmentAccounts`
 * (`securities/investment-scope.util.ts`), which look at the holdings too.
 *
 * The frontend twin is `accountCarriesBalance` in
 * `frontend/src/lib/account-carries-balance.ts`.
 */
export function accountCarriesBalance(
  account: Pick<Account, "isClosed" | "currentBalance">,
): boolean {
  return !account.isClosed || Number(account.currentBalance) !== 0;
}

/**
 * Whether the `accounts` row named by `alias` still counts, in SQL: it is
 * open, it was closed with money left in it, or it was closed still holding
 * securities (`HELD_QUANTITY_THRESHOLD`, the portfolio's own "held"). Pass no
 * alias for an unqualified `FROM accounts`; the columns are always qualified,
 * since a bare `id` inside the subquery would be the holding's.
 */
export function accountCarriesBalanceSql(alias = "accounts"): string {
  return (
    `(${alias}.is_closed = false OR ${alias}.current_balance <> 0 ` +
    `OR EXISTS (SELECT 1 FROM holdings held WHERE held.account_id = ${alias}.id ` +
    `AND ABS(held.quantity) >= ${HELD_QUANTITY_THRESHOLD}))`
  );
}
