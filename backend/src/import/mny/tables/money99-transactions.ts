import {
  MONEY99_CASH_PAIR_ACTIONS,
  translateMoney99Flags,
} from "../model/mny-money99";
import { MnyTransaction, MnyTransfer } from "../model/mny-rows";

interface AdaptedTransactions {
  transactions: MnyTransaction[];
  transfers: MnyTransfer[];
}

/**
 * Money 97-99 `TRN` and `TRN_XFER` rows, rewritten into the shape the mappers
 * read from a Money 2001+ file.
 *
 * Two differences are structural rather than a column alias:
 *
 * - **`grftt` uses another bit layout.** Each row's flags are rebuilt in the
 *   Money Plus layout (`translateMoney99Flags`), so `isVoided`,
 *   `isUnpostedRow` and `isLoanPaymentTemplate` read a Money 99 row correctly.
 * - **Other income and other expenses are a transfer pair** (`collapseCashPairs`).
 */
export function adaptMoney99Transactions(
  transactions: readonly MnyTransaction[],
  transfers: readonly MnyTransfer[],
): AdaptedTransactions {
  return collapseCashPairs(
    transactions.map((row) => ({
      ...row,
      flags: translateMoney99Flags(row.flags),
    })),
    transfers,
    MONEY99_CASH_PAIR_ACTIONS,
  );
}

/**
 * Money 97-2001 record other income and other expenses as an investment row
 * carrying the security and the category, paired through `TRN_XFER` with a
 * plain row in the cash account that carries the amount. Monize has no
 * investment action for either, so the investment row is dropped and the cash
 * row stands alone as an ordinary transaction, taking the category from its
 * partner. A row with no cash partner is left as it is, and the investment
 * mapper reports its action as unknown.
 *
 * `pairActions` is the version's own pair of codes: 12 and 13 in Money 99
 * and Money 2000 alike, measured in each.
 */
export function collapseCashPairs(
  transactions: readonly MnyTransaction[],
  transfers: readonly MnyTransfer[],
  pairActions: ReadonlySet<number>,
): AdaptedTransactions {
  const byHandle = new Map(
    transactions
      .filter((row) => row.handle !== null)
      .map((row) => [row.handle as number, row]),
  );
  const partnerOf = new Map<number, number>();
  for (const transfer of transfers) {
    if (transfer.from !== null && transfer.to !== null) {
      partnerOf.set(transfer.from, transfer.to);
      partnerOf.set(transfer.to, transfer.from);
    }
  }

  const dropped = new Set<number>();
  const standalone = new Map<number, MnyTransaction>();
  for (const row of transactions) {
    if (
      row.handle === null ||
      row.security === null ||
      !pairActions.has(row.action)
    ) {
      continue;
    }
    const partnerHandle = partnerOf.get(row.handle);
    const partner =
      partnerHandle === undefined ? undefined : byHandle.get(partnerHandle);
    if (partner === undefined || partner.security !== null) {
      continue;
    }
    dropped.add(row.handle);
    standalone.set(partnerHandle as number, {
      ...partner,
      linkedAccount: null,
      category: partner.category ?? row.category,
      payee: partner.payee ?? row.payee,
      memo: partner.memo ?? row.memo,
    });
  }

  return {
    transactions: transactions
      .filter((row) => row.handle === null || !dropped.has(row.handle))
      .map((row) =>
        row.handle === null ? row : (standalone.get(row.handle) ?? row),
      ),
    transfers: transfers.filter(
      (transfer) =>
        !(transfer.from !== null && dropped.has(transfer.from)) &&
        !(transfer.to !== null && dropped.has(transfer.to)),
    ),
  };
}
