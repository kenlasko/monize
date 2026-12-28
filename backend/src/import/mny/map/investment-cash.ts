import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import { roundFxRate } from "../../../common/fx-entry.util";
import { roundMoney } from "../../../common/round.util";
import {
  disposalCashAmount,
  supportsAccruedInterest,
} from "../../../securities/accrued-interest.util";
import {
  MappedInvestmentTransaction,
  MappedInvestments,
  MappedTransaction,
  MnyImportedTrade,
  MnyInvestmentCashSource,
} from "../model/mny-import-model";
import { decodeReference } from "../model/mny-model";
import { MnyWarning } from "../model/mny-warnings";
import { MnyTransactionData } from "../tables/read-transactions";
import { indexTransfers } from "./map-transfers";

/**
 * Where a trade's cash row comes from, decided once for every surface that
 * cares.
 *
 * Monize records the cash half of an investment action in one of three places,
 * and only the first is a row the investment writer creates:
 *
 * 1. **The brokerage's cash sleeve.** `writeInvestments` inserts it and links it
 *    through `investment_transactions.transaction_id`.
 * 2. **A funding account Money already has a row in** (issue #1212). That row is
 *    the cash leg; the trade adopts it.
 * 3. **A split leg the trade is embedded in** (issue #1211). The leg carries the
 *    amount; there is no separate cash row at all.
 *
 * Three readers have to agree about which of the three a trade is in -- the
 * writer, the expected-balance computation and the per-account row count -- and
 * the failure mode when they disagree is silent: a balance short or long by the
 * trade, or a verification report that flags every brokerage cash account.
 * Hence one predicate rather than three copies of `cashAmount !== 0`.
 */
export function investmentWritesOwnCashRow(
  transaction: MappedInvestmentTransaction,
): boolean {
  return (
    transaction.cashAccountKey !== null &&
    transaction.cashAmount !== 0 &&
    transaction.cashTransactionId === null &&
    transaction.transactionSplitId === null
  );
}

/**
 * Moves the classification of Money's sleeve-side cash row onto the trade that
 * replaces it.
 *
 * `classifyTradeCashSides` drops that row (issue #1175) and the trade writes
 * the leg itself, so a classification the user put on the cash row rather than
 * on the trade would otherwise vanish with nothing to warn about it: the row
 * exists in the file and is correctly not imported. The leg carries the union
 * of both rows' items, each once.
 */
export function adoptCashLegTags(
  investments: MappedInvestments,
  tradeCashLegTagHandles: ReadonlyMap<number, readonly number[]>,
): MappedInvestments {
  if (tradeCashLegTagHandles.size === 0) {
    return investments;
  }
  return {
    ...investments,
    transactions: investments.transactions.map((transaction) => {
      // A synthesized leg writes the cash of the row it stands for.
      const handle = transaction.handle ?? transaction.sourceHandle ?? null;
      const adopted =
        handle === null ? undefined : tradeCashLegTagHandles.get(handle);
      return adopted === undefined
        ? transaction
        : {
            ...transaction,
            tagHandles: [...new Set([...transaction.tagHandles, ...adopted])],
          };
    }),
  };
}

/**
 * Classification items the trades this import writes a cash leg for carry --
 * the leg is the row a tag lands on, so a share-only action, an adopted funding
 * row or an embedding split leg contributes nothing here (their own rows did).
 */
export function referencedTradeTags(
  investments: MappedInvestments,
): ReadonlySet<number> {
  return new Set(
    investments.transactions
      .filter(investmentWritesOwnCashRow)
      .flatMap((transaction) => transaction.tagHandles),
  );
}

/**
 * The categories the investment rows name: an income category, and the Expense
 * category an other expense's charge line carries. With "referenced categories
 * only" a category no row names is not created, so whatever drops a row works
 * this out again from the rows that are left.
 */
export function referencedTradeCategories(
  transactions: readonly MappedInvestmentTransaction[],
): ReadonlySet<number> {
  return new Set(
    transactions
      .flatMap((transaction) => [
        transaction.incomeCategoryHandle,
        ...(transaction.charges ?? []).map((line) => line.categoryHandle),
      ])
      .filter((handle): handle is number => handle != null),
  );
}

/**
 * The trades the transaction mapper needs to see, keyed by `TRN.htrn`.
 *
 * Only rows that will really be written are in it: a security-carrying `TRN`
 * row the investment mapper skipped -- an unknown `act`, a currency
 * pseudo-security, an account the user left out -- is not a trade, and a
 * banking row paired to one must stay exactly as Money wrote it.
 */
export function tradesByHandle(
  investments: MappedInvestments,
): ReadonlyMap<number, MnyImportedTrade> {
  const trades = new Map<number, MnyImportedTrade>();
  for (const transaction of investments.transactions) {
    if (transaction.handle === null) {
      continue;
    }
    trades.set(transaction.handle, {
      accountKey: transaction.accountKey,
      action: transaction.action,
      cashAmount: transaction.cashAmount,
      // Compared with Money's own legs, which are in the account's currency.
      accruedInterest:
        transaction.cashAccruedInterest ?? transaction.accruedInterest,
      status: transaction.status,
    });
  }
  // The legs that write the cash of a row Money recorded as one (an employee
  // exercise): the row's trade moves their sum, and only its own sleeve can
  // hold Money's copy of it.
  for (const leg of investments.transactions) {
    const trade =
      leg.handle === null && leg.sourceHandle !== undefined
        ? trades.get(leg.sourceHandle)
        : undefined;
    if (trade === undefined) {
      continue;
    }
    trades.set(leg.sourceHandle as number, {
      ...trade,
      cashAmount: roundMoney(trade.cashAmount + leg.cashAmount),
      cashInOwnSleeveOnly: true,
    });
  }
  return trades;
}

/** `TRN.htrn` -> the security-to-account rate its trade was converted at. */
export function tradeRatesByHandle(
  investments: MappedInvestments,
): ReadonlyMap<number, number> {
  return new Map(
    investments.transactions.flatMap(({ handle, exchangeRate }) =>
      handle === null ? [] : [[handle, exchangeRate] as const],
    ),
  );
}

/**
 * Points each trade at the banking row that already records its cash.
 *
 * The rate is derived, not defaulted. A trade funded from an account in another
 * currency has two amounts Money recorded for one event -- the trade's total in
 * the security's currency and the funding row's amount in the account's -- and
 * their ratio is the rate that settlement actually happened at. Writing 1 there
 * would post the cash unconverted, which is the "rate 1 means same currency,
 * never no rate found" rule: the cash side would be short or long by the whole
 * FX spread. `cashAmount !== 0` is what puts a trade in this map at all, and
 * `cashAmountOf` returns 0 whenever `totalAmount` is 0, so the divisor is
 * always positive here.
 *
 * The divisor is what the trade moved, accrued interest included -- the funding
 * row's amount carries it, so dividing by proceeds alone would inflate the rate
 * by the interest.
 */
export function applyInvestmentCashSources(
  investments: MappedInvestments,
  sources: ReadonlyMap<number, MnyInvestmentCashSource>,
): MappedInvestments {
  if (sources.size === 0) {
    return investments;
  }

  const settled = investments.transactions.map(
    (transaction): MappedInvestmentTransaction => {
      const source =
        transaction.handle === null
          ? undefined
          : sources.get(transaction.handle);
      if (source === undefined) {
        return transaction;
      }

      return {
        ...transaction,
        cashAccountKey: source.accountKey,
        // One movement of money, so one VOID boundary. An embedded row takes
        // its parent's status outright (`createEmbeddedForSplit`); an adopted
        // funding row and its trade void together, and `mapOne` applies the
        // other direction so the pair cannot end up half voided.
        status:
          source.status === TransactionStatus.VOID
            ? TransactionStatus.VOID
            : source.splitId !== null
              ? source.status
              : transaction.status,
        // Null for an embedded split, matching `createEmbeddedForSplit`: the
        // parent transaction's own account is the cash side there, so naming a
        // funding account as well would claim a second one.
        fundingAccountKey: source.splitId === null ? source.accountKey : null,
        cashTransactionId: source.transactionId,
        transactionSplitId: source.splitId,
        // The source settles in the account's currency and the total is in the
        // security's, so a source in the account's currency keeps the rate the
        // mapper already put on the trade (1 for a same-currency trade).
        exchangeRate:
          source.currencyCode === transaction.currencyCode
            ? transaction.exchangeRate
            : transaction.totalAmount <= 0
              ? 1
              : roundFxRate(
                  Math.abs(source.amount) /
                    disposalCashAmount(
                      transaction.totalAmount,
                      transaction.accruedInterest,
                    ),
                ),
      };
    },
  );

  // A redemption's accrued interest is the same event, so it takes the status
  // and the rate its redemption settled at: a payout voided on the cash side
  // paid no interest either (docs/specs/redemption-accrued-interest.md 2.4).
  const redemptionById = new Map(
    settled
      .filter(
        (transaction) =>
          supportsAccruedInterest(transaction.action) &&
          transaction.handle !== null &&
          sources.has(transaction.handle),
      )
      .map((transaction) => [transaction.id, transaction]),
  );
  return {
    ...investments,
    transactions: settled.map((transaction) => {
      const redemption =
        transaction.handle === null && transaction.linkedInvestmentId !== null
          ? redemptionById.get(transaction.linkedInvestmentId)
          : undefined;
      return redemption === undefined
        ? transaction
        : {
            ...transaction,
            status: redemption.status,
            exchangeRate: redemption.exchangeRate,
          };
    }),
  };
}

/**
 * Drops generated interest companions when Money's original split was kept.
 * The preserved sibling leg already records that income, and an embedded
 * investment row cannot carry a companion through the normal write API.
 *
 * An interest category the companion was given goes with it, so one that no
 * sibling leg holds is reported as left off (issue #3353).
 */
export function reconcileEmbeddedAccruedInterest(
  investments: MappedInvestments,
  transactions: readonly Pick<MappedTransaction, "splits">[],
): MappedInvestments {
  const embeddedRedemptions = investments.transactions.filter(
    (transaction) =>
      supportsAccruedInterest(transaction.action) &&
      transaction.transactionSplitId !== null &&
      transaction.linkedInvestmentId !== null,
  );
  if (embeddedRedemptions.length === 0) {
    return investments;
  }

  const redemptionIds = new Set(
    embeddedRedemptions.map((transaction) => transaction.id),
  );
  const companionIds = new Set(
    embeddedRedemptions.map(
      (transaction) => transaction.linkedInvestmentId as string,
    ),
  );

  const siblingsBySplitId = new Map(
    transactions.flatMap(({ splits }) =>
      splits.map((split) => [split.id, splits] as const),
    ),
  );
  const companionById = new Map(
    investments.transactions
      .filter((transaction) => companionIds.has(transaction.id))
      .map((transaction) => [transaction.id, transaction]),
  );
  const lost = embeddedRedemptions.filter((redemption) => {
    const category =
      companionById.get(redemption.linkedInvestmentId as string)
        ?.incomeCategoryHandle ?? null;
    const legs =
      siblingsBySplitId.get(redemption.transactionSplitId as string) ?? [];
    return (
      category !== null && !legs.some((leg) => leg.categoryHandle === category)
    );
  });

  const kept = investments.transactions
    .filter((transaction) => !companionIds.has(transaction.id))
    .map((transaction) =>
      redemptionIds.has(transaction.id)
        ? {
            ...transaction,
            accruedInterest: 0,
            linkedInvestmentId: null,
          }
        : transaction,
    );

  return {
    ...investments,
    // A dropped companion no longer names its category; a kept leg that holds
    // it is counted with the banking rows.
    referencedCategories: referencedTradeCategories(kept),
    warnings: [
      ...investments.warnings,
      ...lost.map((redemption): MnyWarning => ({
        code: "investmentCategoryNotHeld",
        subject: `htrn=${redemption.handle}`,
        detail: redemption.action,
        row: {
          handle: redemption.handle ?? 0,
          accountKey: redemption.accountKey,
          date: redemption.transactionDate,
          amount: redemption.cashAmount,
          payeeHandle: redemption.payeeHandle,
          reference: null,
          memo: redemption.description,
        },
      })),
    ],
    transactions: kept,
  };
}

/**
 * Names each trade whose cash Money moved through an account the user left out.
 *
 * With no banking row to adopt, the trade writes its cash in the investment
 * account's own cash, where Money's register has no such row. The balance check
 * flags that account; these say why, so the reader can import the other account.
 */
export function excludedCashAccountWarnings(
  investments: MappedInvestments,
  transactions: MnyTransactionData,
  accountKeyByHandle: ReadonlyMap<number, string>,
): MnyWarning[] {
  const { partnerByHandle } = indexTransfers(
    transactions.transfers,
    transactions.transactions,
  );
  const byHandle = new Map(
    transactions.transactions.map((row) => [row.handle, row]),
  );
  const parentOf = new Map(
    transactions.splits.map(({ child, parent }) => [child, parent]),
  );
  // A synthesized leg writes the cash of the row it stands for, which is one row
  // in Money however many legs it became: their sum is what that row moved.
  const cashTrades = new Map<number, MappedInvestmentTransaction>();
  for (const trade of investments.transactions) {
    const handle = trade.handle ?? trade.sourceHandle ?? null;
    if (
      handle === null ||
      trade.status === TransactionStatus.VOID ||
      !investmentWritesOwnCashRow(trade)
    ) {
      continue;
    }
    const cashAmount = roundMoney(
      (cashTrades.get(handle)?.cashAmount ?? 0) + trade.cashAmount,
    );
    cashTrades.set(handle, { ...trade, cashAmount });
  }
  return [...cashTrades].flatMap(([handle, trade]): MnyWarning[] => {
    const partner = partnerByHandle.get(handle);
    // A split leg may carry no account; its parent's is the one that paid.
    const account =
      partner === undefined
        ? null
        : (byHandle.get(partner)?.account ??
          byHandle.get(parentOf.get(partner) ?? null)?.account ??
          null);
    if (account === null || accountKeyByHandle.has(account)) {
      return [];
    }
    return [
      {
        code: "tradeCashAcrossExcludedAccount",
        subject: `htrn=${handle}`,
        detail: `hacct=${account}`,
        row: {
          handle,
          accountKey: trade.accountKey,
          date: trade.transactionDate,
          amount: trade.cashAmount,
          payeeHandle: trade.payeeHandle,
          reference: decodeReference(byHandle.get(handle)?.reference ?? null),
          memo: trade.description,
        },
      },
    ];
  });
}
