import { translateMoney99Flags } from "../model/mny-money99";
import { MnyTransaction, MnyTransfer } from "../model/mny-rows";

interface AdaptedTransactions {
  transactions: MnyTransaction[];
  transfers: MnyTransfer[];
}

/**
 * Money 97-99 `TRN` and `TRN_XFER` rows, rewritten into the shape the mappers
 * read from a Money 2001+ file: each row's `grftt` is rebuilt in the Money
 * Plus bit layout (`translateMoney99Flags`), so `isVoided`, `isUnpostedRow`
 * and `isLoanPaymentTemplate` read a Money 99 row correctly.
 *
 * Other income and other expenses stay the transfer pair Money wrote: an
 * investment row carrying the security and the category, paired through
 * `TRN_XFER` with the cash row. They import as MISC_INCOME and MISC_EXPENSE,
 * whose cash leg is that cash row, as a dividend's is (issue #2975).
 */
export function adaptMoney99Transactions(
  transactions: readonly MnyTransaction[],
  transfers: readonly MnyTransfer[],
): AdaptedTransactions {
  return {
    transactions: transactions.map((row) => ({
      ...row,
      flags: translateMoney99Flags(row.flags),
    })),
    transfers: [...transfers],
  };
}
