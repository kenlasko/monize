import {
  applyActionToQuantity,
  SHARE_MOVING_ACTIONS,
} from "../../../securities/investment-replay.util";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import {
  FIAT_MONEY_DECIMALS,
  fromScaledUnits,
  roundMoney,
  roundToDecimals,
  toScaledUnits,
} from "../../../common/round.util";
import { mapInvestmentAction } from "../model/mny-actions";
import {
  MNY_ACCOUNT_TYPE,
  isLoanPaymentTemplate,
  isRecurrenceTemplate,
  isUnpostedRow,
  isVoided,
} from "../model/mny-model";
import {
  MnyAccount,
  MnyInvestmentDetail,
  MnyLot,
  MnyTransaction,
} from "../model/mny-rows";
import { MnyTransactionData } from "../tables/read-transactions";
import { indexTransfers } from "./map-transfers";

/**
 * What Money itself would show, read from the file's own rows (issue #3350).
 *
 * The verification report used to compare Monize's ledger with a total of the
 * rows the mapper produced, so a row the mapper skipped or misread was missing
 * from both sides and the two agreed. These figures are the other side: the
 * sum of each account's register rows, and the share counts of the lots and
 * the trade rows, computed from the `TRN`, `LOT` and `TRN_INV` rows and nothing
 * the mapper computes. `money-file-figures.guard.spec.ts` holds the imports.
 *
 * Three things are shared, and so are not checked here: which rows Money posts
 * at all (`mny-model.ts`, facts about the file format), what an `act` code does
 * to a share count (`mny-actions.ts`) for a security Money keeps no lots for,
 * and the exchange rate of a CD traded by amount in another currency.
 */

const QUANTITY_DECIMALS = 8;

const MOVES_SHARES: ReadonlySet<InvestmentAction> = new Set(
  SHARE_MOVING_ACTIONS,
);

/** Which Monize account each Money account became; identity only. */
export interface MoneyAccountIdentity {
  readonly accounts: readonly {
    readonly key: string;
    readonly handle: number | null;
    readonly linkedKey: string | null;
  }[];
  readonly keyByHandle: ReadonlyMap<number, string>;
}

/** One position, in the file's own words. */
export interface MoneyShareCount {
  /**
   * Shares the account holds, or null when the file has a row that moves
   * shares of this security and does not settle which way or how many.
   */
  readonly quantity: number | null;
  /**
   * Rows with a share count under an activity code the import does not know,
   * and share-moving rows with no `TRN_INV` row to say how many.
   */
  readonly unreadRows: number;
}

export function positionKey(
  accountKey: string,
  securityHandle: number,
): string {
  return `${accountKey}|${securityHandle}`;
}

/**
 * Whether Money's register and holdings show the row: posted and dated.
 *
 * The loan-payment bit is read on a cash row only. Money 2000 sets the same bit
 * on both rows of a short position moved between accounts, which are postings:
 * its lots hold them (`sample-money2000-de-investments.mny`).
 */
function isPosted(
  row: MnyTransaction,
  splitLegs: ReadonlySet<number>,
): boolean {
  return (
    row.handle !== null &&
    row.date !== null &&
    !splitLegs.has(row.handle) &&
    !isVoided(row.flags) &&
    !isUnpostedRow(row.flags) &&
    (row.security !== null || !isLoanPaymentTemplate(row.flags)) &&
    !isRecurrenceTemplate(row.frequency)
  );
}

/** A `TRN_SPLIT` row with no parent splits nothing, so its row stands alone. */
function splitLegHandles(transactions: MnyTransactionData): Set<number> {
  return new Set(
    transactions.splits.flatMap(({ child, parent }) =>
      child === null || parent === null ? [] : [child],
    ),
  );
}

export interface MoneyRegisterInput {
  /** `ACCT`, for the opening balances. */
  readonly moneyAccounts: readonly MnyAccount[];
  readonly transactions: MnyTransactionData;
  readonly identity: MoneyAccountIdentity;
  /** Rows dated later are left out, as Monize's own balance leaves them out. */
  readonly asOf: string;
}

/**
 * Account key -> the final balance of Money's own register: the opening
 * balance plus every posted cash row.
 *
 * A trade's row (one with a security) is not a register row: Money writes the
 * cash it moved as a row of its own, in whichever account paid or was paid. A
 * dangling `TRN_XFER` side is a phantom Money does not show, and the import
 * names each one it leaves out. An investment account with no cash companion
 * has no register at all, so its cash is its opening balance, except in a Money
 * 97-99 file, where that field is the shares' estimated value and not cash.
 */
export function moneyRegisterBalances(
  input: MoneyRegisterInput,
): Map<string, number> {
  const { transactions, identity, asOf } = input;
  const moneyByHandle = new Map(
    input.moneyAccounts.map((account) => [account.handle, account]),
  );
  const handleByKey = new Map(
    identity.accounts.map(({ key, handle }) => [key, handle]),
  );
  /** A brokerage side holds no cash: its opening balance is its cash side's. */
  const openingOf = (account: MoneyAccountIdentity["accounts"][number]) => {
    const own = moneyByHandle.get(account.handle);
    if (account.handle !== null) {
      return own === undefined || own.type === MNY_ACCOUNT_TYPE.INVESTMENT
        ? 0
        : own.openingBalance;
    }
    // The cash side Monize adds to an investment account with no companion.
    if (transactions.format === "jet3") {
      return 0;
    }
    const investment =
      account.linkedKey === null ? null : handleByKey.get(account.linkedKey);
    return moneyByHandle.get(investment ?? null)?.openingBalance ?? 0;
  };
  const totals = new Map<string, bigint>(
    identity.accounts.map((account) => [
      account.key,
      toScaledUnits(openingOf(account), FIAT_MONEY_DECIMALS),
    ]),
  );

  const legs = splitLegHandles(transactions);
  const { orphanedHandles } = indexTransfers(
    transactions.transfers,
    transactions.transactions,
  );
  for (const row of transactions.transactions) {
    if (
      row.security !== null ||
      row.account === null ||
      !isPosted(row, legs) ||
      (row.date as string) > asOf ||
      orphanedHandles.has(row.handle as number)
    ) {
      continue;
    }
    const key = identity.keyByHandle.get(row.account);
    const total = key === undefined ? undefined : totals.get(key);
    if (key === undefined || total === undefined) {
      continue;
    }
    totals.set(key, total + toScaledUnits(row.amount, FIAT_MONEY_DECIMALS));
  }

  return new Map(
    [...totals].map(([key, units]) => [
      key,
      fromScaledUnits(units, FIAT_MONEY_DECIMALS),
    ]),
  );
}

/**
 * Shares Money's tax lots say each account holds.
 *
 * A lot with a purchase and no sale is open. A lot with a sale and no purchase
 * is the open part of a short, so it counts below zero: in
 * `sample-moneyplus-regression.mny` a short of 116 covered by 5.17 leaves such
 * a lot of 110.83.
 */
export function openLotPositions(
  lots: readonly MnyLot[],
  accountKeyByHandle: ReadonlyMap<number, string>,
): Map<string, number> {
  const positions = new Map<string, number>();
  for (const lot of lots) {
    const closed = lot.buyTransaction !== null && lot.sellTransaction !== null;
    if (closed || lot.account === null || lot.security === null) {
      continue;
    }
    const accountKey = accountKeyByHandle.get(lot.account);
    if (accountKey === undefined) {
      continue;
    }
    const key = positionKey(accountKey, lot.security);
    const shares = lot.sellTransaction === null ? lot.quantity : -lot.quantity;
    positions.set(key, (positions.get(key) ?? 0) + shares);
  }
  return positions;
}

/**
 * The units a trade row moves, at the places a share count is stored with.
 *
 * An option's expiry closes whatever is held: Money's own quantity on the row
 * can be larger and would turn the position over (`option-expiries.ts`).
 *
 * Money 97-99 buys a CD by amount, with no units; it holds the principal as
 * units of 1, and a unit is in the security's currency while the row's amount
 * is in the account's. Interest reinvested in such a position and a sale out of
 * it are by amount too; a sale closes no more than is held, the rest being gain.
 *
 * Null when the row moves shares and the file does not say how many, which is
 * also a trade by amount with no rate to put it in the security's currency, and
 * a sale by amount with nothing held.
 */
function unitsOf(
  row: MnyTransaction,
  action: InvestmentAction,
  detail: MnyInvestmentDetail | undefined,
  format: MnyTransactionData["format"],
  rate: number | undefined,
  held: number,
  heldByAmount: boolean,
): number | null {
  if (action === InvestmentAction.EXPIRATION) {
    return Math.abs(held);
  }
  const units = roundToDecimals(
    Math.abs(detail?.quantity ?? 0),
    QUANTITY_DECIMALS,
  );
  const sale = action === InvestmentAction.SELL;
  const byAmount =
    format === "jet3" &&
    (action === InvestmentAction.BUY ||
      (heldByAmount &&
        row.amount !== 0 &&
        (sale || action === InvestmentAction.REINVEST_INTEREST))) &&
    units === 0 &&
    !detail?.price;
  if (!byAmount) {
    return detail === undefined && MOVES_SHARES.has(action) ? null : units;
  }
  if (rate === undefined) {
    return null;
  }
  const total = roundMoney(Math.abs(row.amount) / rate);
  const commission = roundMoney(Math.abs(detail?.commission ?? 0) / rate);
  if (sale) {
    return held > 0 ? Math.min(roundMoney(total + commission), held) : null;
  }
  return Math.max(roundMoney(total - commission), 0);
}

/**
 * Positions bought by amount in which no posted row states units, the only ones
 * whose later rows can be read as units of 1: a share position whose sale lost
 * its `TRN_INV` row is not one.
 */
function positionsHeldByAmount(
  rows: readonly MnyTransaction[],
  detailByHandle: ReadonlyMap<number | null, MnyInvestmentDetail>,
  codes: MnyTransactionData["actionCodes"],
): ReadonlySet<string> {
  const keyOf = (row: MnyTransaction) => `${row.account}|${row.security}`;
  const counted = new Set(
    rows
      .filter((row) => (detailByHandle.get(row.handle)?.quantity ?? 0) !== 0)
      .map(keyOf),
  );
  return new Set(
    rows
      .filter(
        (row) =>
          mapInvestmentAction(row.action, codes) === InvestmentAction.BUY &&
          row.amount !== 0 &&
          !detailByHandle.get(row.handle)?.price,
      )
      .map(keyOf)
      .filter((key) => !counted.has(key)),
  );
}

/**
 * Share counts from Money's trade rows themselves, for the securities Money
 * keeps no lots for (CDs, money-market funds, Money's "Other" securities).
 *
 * Every posted row counts, including one the mapper skipped, so a skipped row
 * leaves the import short of this figure. A row whose activity code is unknown
 * but that carries units, or one that moves shares and has no units recorded,
 * makes the position unknown rather than a total that silently leaves it out.
 */
export function moneyTradePositions(input: {
  readonly transactions: MnyTransactionData;
  readonly details: readonly MnyInvestmentDetail[];
  readonly accountKeyByHandle: ReadonlyMap<number, string>;
  /** `htrn` -> security-to-account rate, 1 within one currency. */
  readonly rateByHandle: ReadonlyMap<number, number>;
}): Map<string, MoneyShareCount> {
  const { transactions, details, accountKeyByHandle, rateByHandle } = input;
  const detailByHandle = new Map(
    details.map((detail) => [detail.transaction, detail]),
  );
  const legs = splitLegHandles(transactions);
  const rows = transactions.transactions
    .filter((row) => row.security !== null && isPosted(row, legs))
    .sort(
      (a, b) =>
        (a.date as string).localeCompare(b.date as string) ||
        (a.handle as number) - (b.handle as number),
    );

  const byAmount = positionsHeldByAmount(
    rows,
    detailByHandle,
    transactions.actionCodes,
  );
  const held = new Map<string, number>();
  const unread = new Map<string, number>();
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const accountKey =
      row.account === null ? undefined : accountKeyByHandle.get(row.account);
    if (accountKey === undefined) {
      continue;
    }
    const key = positionKey(accountKey, row.security as number);
    const detail = detailByHandle.get(row.handle);
    const action = mapInvestmentAction(row.action, transactions.actionCodes);
    const before = held.get(key) ?? 0;
    const posKey = `${row.account}|${row.security}`;
    const heldByAmount = byAmount.has(posKey);
    let available = before;
    if (heldByAmount && action === InvestmentAction.SELL) {
      let later = 0;
      for (let j = index + 1; j < rows.length; j++) {
        const other = rows[j];
        if (other.date !== row.date) break;
        if (`${other.account}|${other.security}` !== posKey) continue;
        const otherAction = mapInvestmentAction(
          other.action,
          transactions.actionCodes,
        );
        if (
          otherAction === InvestmentAction.BUY ||
          otherAction === InvestmentAction.REINVEST_INTEREST
        ) {
          const otherUnits = unitsOf(
            other,
            otherAction,
            detailByHandle.get(other.handle),
            transactions.format,
            rateByHandle.get(other.handle as number),
            0,
            true,
          );
          if (otherUnits !== null) later += otherUnits;
        }
      }
      available = roundToDecimals(before + later, QUANTITY_DECIMALS);
    }
    const units =
      action === null
        ? null
        : unitsOf(
            row,
            action,
            detail,
            transactions.format,
            rateByHandle.get(row.handle as number),
            available,
            heldByAmount,
          );
    if (action !== null && units !== null) {
      held.set(
        key,
        roundToDecimals(
          applyActionToQuantity(before, action, units),
          QUANTITY_DECIMALS,
        ),
      );
    } else if (action !== null || (detail?.quantity ?? 0) !== 0) {
      unread.set(key, (unread.get(key) ?? 0) + 1);
    }
  }

  return new Map(
    [...new Set([...held.keys(), ...unread.keys()])].map((key) => {
      const unreadRows = unread.get(key) ?? 0;
      return [
        key,
        {
          quantity:
            unreadRows > 0
              ? null
              : roundToDecimals(held.get(key) ?? 0, QUANTITY_DECIMALS),
          unreadRows,
        },
      ];
    }),
  );
}
