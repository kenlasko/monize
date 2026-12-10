import { MNY_ACCOUNT_TYPE } from "../model/mny-model";
import { MnyAccount, MnyLot, MnyTransaction } from "../model/mny-rows";

/**
 * Money's watch account in a file that does not flag it.
 *
 * Every Money 2001+ file measured carries one "Investments to Watch" account
 * with `ACCT.fWatch = true`, which imports excluded from net worth. A German
 * Money 2000 (v8.0) file (issue #2975) has the same account, `Anlagefavoriten`
 * ("investment favourites"), but every row's `fWatch` is false, so it imported
 * as an ordinary investment pair in the file's original currency.
 *
 * Only when the file flags no account at all is one recognised by shape: an
 * investment account with no cash companion on either side of `hacctRel`, a
 * zero opening balance, and no `TRN` or `LOT` row. Money creates its own
 * investment accounts with a companion, and an account holding nothing has
 * nothing a net-worth exclusion could hide, so a wrong guess costs nothing.
 */
export function recogniseUnflaggedWatchAccounts(
  accounts: readonly MnyAccount[],
  transactions: readonly MnyTransaction[],
  lots: readonly MnyLot[],
): MnyAccount[] {
  if (accounts.some((account) => account.watch)) {
    return [...accounts];
  }

  const related = new Set(
    accounts
      .map((account) => account.relatedAccount)
      .filter((handle): handle is number => handle !== null),
  );
  const used = new Set<number>();
  for (const row of [...transactions, ...lots]) {
    if (row.account !== null) {
      used.add(row.account);
    }
  }

  return accounts.map((account) =>
    account.handle !== null &&
    account.type === MNY_ACCOUNT_TYPE.INVESTMENT &&
    account.relatedAccount === null &&
    !related.has(account.handle) &&
    account.openingBalance === 0 &&
    !used.has(account.handle)
      ? { ...account, watch: true }
      : account,
  );
}
