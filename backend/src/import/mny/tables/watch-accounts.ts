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
 * Only in a file that records `fWatch` and sets it on no account is one
 * recognised, and only the file's first account: Money creates the watch
 * account with the file, and every watch account measured (Money 2000, 2001,
 * 2002, 2008 and the CD-redemption sample) is `hacct` 1, the lowest handle. It
 * must also have the watch account's shape: an open investment account with no
 * cash companion on either side of `hacctRel`, a zero opening balance, and no
 * `TRN` or `LOT` row. An empty brokerage account the user opened later has a
 * higher handle and is never taken for it; a watch account that holds rows is
 * left as an ordinary pair, which is what the file says. A Money 97-99 file has
 * no `fWatch` column at all and its accounts are left as they are.
 *
 * A wrong guess is not free: the account is created excluded from net worth,
 * and stays so until the user changes it. That is why the wizard shows it
 * unticked rather than dropping it, so the person sees the decision.
 */
export function recogniseUnflaggedWatchAccounts(
  accounts: readonly MnyAccount[],
  transactions: readonly MnyTransaction[],
  lots: readonly MnyLot[],
  fileRecordsWatch: boolean,
): MnyAccount[] {
  if (!fileRecordsWatch || accounts.some((account) => account.watch)) {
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

  const handles = accounts
    .map((account) => account.handle)
    .filter((handle): handle is number => handle !== null);
  if (handles.length === 0) {
    return [...accounts];
  }
  const firstHandle = Math.min(...handles);

  const candidates = accounts.filter(
    (account) =>
      account.handle === firstHandle &&
      !account.closed &&
      account.type === MNY_ACCOUNT_TYPE.INVESTMENT &&
      account.relatedAccount === null &&
      !related.has(account.handle) &&
      account.openingBalance === 0 &&
      !used.has(account.handle),
  );
  if (candidates.length !== 1) {
    return [...accounts];
  }
  const [watch] = candidates;
  return accounts.map((account) =>
    account === watch ? { ...account, watch: true } : account,
  );
}
