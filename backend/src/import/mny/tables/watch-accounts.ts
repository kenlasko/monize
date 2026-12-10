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
 * recognised by shape: an investment account with no cash companion on either
 * side of `hacctRel`, a zero opening balance, and no `TRN` or `LOT` row. Money
 * keeps exactly one watch account, so the shape decides only when exactly one
 * account has it; two or more are ambiguous (an empty account the user opened
 * looks the same) and none is flagged. A Money 97-99 file has no `fWatch`
 * column at all and its accounts are left as they are.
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

  const candidates = accounts.filter(
    (account) =>
      account.handle !== null &&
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
