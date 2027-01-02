import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { derivePriceFromTotal } from "../../../securities/investment-amount.util";
import { applyActionToQuantity } from "../../../securities/investment-replay.util";
import { roundToDecimals } from "../../../common/round.util";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import { MappedInvestmentTransaction } from "../model/mny-import-model";
import { mapInvestmentAction } from "../model/mny-actions";
import {
  billTemplateHandles,
  isRecurrenceTemplate,
  isUnpostedRow,
  isVoided,
} from "../model/mny-model";
import {
  MnyBill,
  MnyInvestmentDetail,
  MnyTransaction,
} from "../model/mny-rows";
import { MnyTransactionData } from "../tables/read-transactions";
import { positionKey } from "./money-file-figures";

const QUANTITY_DECIMALS = 8;
const PRICE_DECIMALS = 6;

/**
 * Positions Money 97-99 holds by amount: CDs and fixed-income funds whose every
 * posted row states money and no units (issue #3516). A purchase becomes units
 * of 1, so the interest reinvested in it and the sale that closes it have to be
 * units of 1 too, or the position never closes.
 *
 * Only a position with a posted purchase by amount and no posted row stating
 * units qualifies. A share position whose sale merely lost its `TRN_INV` row
 * must not lose as many shares as the sale's amount in money.
 */

type Trades = Pick<
  MnyTransactionData,
  "transactions" | "splits" | "format" | "actionCodes"
>;

/** `hacct|hsec` of every position held by amount. */
export function amountHeldPositions(
  { transactions, splits, format, actionCodes }: Trades,
  details: readonly MnyInvestmentDetail[],
  bills: readonly MnyBill[] = [],
): ReadonlySet<string> {
  if (format !== "jet3") {
    return new Set();
  }
  const splitChildren = new Set(splits.map((split) => split.child));
  const templates = billTemplateHandles(bills, transactions);
  const detailByHandle = new Map(
    details.map((detail) => [detail.transaction, detail]),
  );
  const bought = new Set<string>();
  const counted = new Set<string>();
  for (const row of transactions) {
    if (
      row.handle === null ||
      row.security === null ||
      row.account === null ||
      isVoided(row.flags) ||
      splitChildren.has(row.handle) ||
      templates.has(row.handle) ||
      isRecurrenceTemplate(row.frequency) ||
      isUnpostedRow(row.flags)
    ) {
      continue;
    }
    const key = moneyPosition(row);
    const detail = detailByHandle.get(row.handle);
    if (detail?.quantity) {
      counted.add(key);
    } else if (
      mapInvestmentAction(row.action, actionCodes) === InvestmentAction.BUY &&
      !detail?.price &&
      row.amount !== 0
    ) {
      bought.add(key);
    }
  }
  return new Set([...bought].filter((key) => !counted.has(key)));
}

export function moneyPosition(
  row: Pick<MnyTransaction, "account" | "security">,
): string {
  return `${row.account}|${row.security}`;
}

function sameDayLaterAcquisitions(
  transactions: readonly MappedInvestmentTransaction[],
  fromIndex: number,
  key: string,
  date: string,
): number {
  let added = 0;
  for (let j = fromIndex + 1; j < transactions.length; j++) {
    const other = transactions[j];
    if (other.transactionDate !== date) break;
    if (
      other.status === TransactionStatus.VOID ||
      other.quantity === null ||
      positionKey(other.accountKey, other.securityHandle) !== key
    ) {
      continue;
    }
    if (
      other.action === InvestmentAction.BUY ||
      other.action === InvestmentAction.REINVEST_INTEREST
    ) {
      added += other.quantity;
    }
  }
  return roundToDecimals(added, QUANTITY_DECIMALS);
}

/**
 * Limits each sale by amount to the units held (including same-date
 * acquisitions that sort after the sale), in replay order.
 *
 * A CD redeemed above its principal with no interest row pays more than the
 * units it closes. The excess is the gain, so it stays in the total and raises
 * the price instead of turning the position negative. A sale with nothing held
 * has no units to close: it keeps none, and `onNothingHeld` reports it.
 */
export function limitSalesToHeld(
  transactions: readonly MappedInvestmentTransaction[],
  saleHandles: ReadonlySet<number>,
  onNothingHeld: (handle: number) => void,
): MappedInvestmentTransaction[] {
  const held = new Map<string, number>();
  return transactions.map((transaction, index) => {
    const key = positionKey(transaction.accountKey, transaction.securityHandle);
    const before = held.get(key) ?? 0;
    const available =
      transaction.handle !== null && saleHandles.has(transaction.handle)
        ? roundToDecimals(
            before +
              sameDayLaterAcquisitions(
                transactions,
                index,
                key,
                transaction.transactionDate,
              ),
            QUANTITY_DECIMALS,
          )
        : before;
    const limited =
      transaction.handle !== null && saleHandles.has(transaction.handle)
        ? limitSale(transaction, available)
        : transaction;
    if (limited.quantity === null) {
      if (limited !== transaction) onNothingHeld(transaction.handle as number);
      return limited;
    }
    if (limited.status !== TransactionStatus.VOID) {
      held.set(
        key,
        roundToDecimals(
          applyActionToQuantity(before, limited.action, limited.quantity),
          QUANTITY_DECIMALS,
        ),
      );
    }
    return limited;
  });
}

function limitSale(
  sale: MappedInvestmentTransaction,
  available: number,
): MappedInvestmentTransaction {
  if (
    sale.quantity === null ||
    sale.quantity <= available ||
    sale.status === TransactionStatus.VOID
  ) {
    return sale;
  }
  if (available <= 0) {
    return { ...sale, quantity: null, price: null };
  }
  const derived = derivePriceFromTotal({
    action: sale.action,
    totalAmount: sale.totalAmount,
    quantity: available,
    commission: sale.commission,
  });
  // `investment_transactions.price` is `decimal(24,10)`; the importer rounds
  // derived prices to 6 decimals (`PRICE_DECIMALS`).
  return {
    ...sale,
    quantity: available,
    price: derived === null ? null : roundToDecimals(derived, PRICE_DECIMALS),
  };
}
