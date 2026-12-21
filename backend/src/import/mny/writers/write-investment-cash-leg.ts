import { randomUUID } from "node:crypto";
import { FIAT_MONEY_DECIMALS, roundMoney } from "../../../common/round.util";
import type { InvestmentCashLegText } from "../../../securities/investment-cash-payee.util";
import { MappedInvestmentTransaction } from "../model/mny-import-model";
import { TagLink, tagIdsFor } from "./write-tags";

/**
 * The cash row of an imported investment row, as data: a plain transaction in
 * the cash account. `writeInvestments` builds the activity label and inserts
 * the rows; this file decides what the row holds, once for a trade's linked
 * cash leg and for the cash of an option row the import refused
 * (`keptCashRows`).
 */

/** The parts of the investment writer's input a cash row reads. */
export interface CashLegInput {
  readonly accountIdByKey: ReadonlyMap<string, string>;
  readonly payeeIdByHandle: ReadonlyMap<number, string>;
  readonly payeeNameByHandle: ReadonlyMap<number, string>;
  readonly symbolByHandle: ReadonlyMap<number, string>;
  readonly tagIdByHandle: ReadonlyMap<number, string>;
  readonly moneyPlaces?: ReadonlyMap<string, number>;
}

/** The row's identity and the label the writer built for its activity. */
export interface CashLegRowContext {
  readonly id: string;
  readonly userId: string;
  readonly accountId: string;
  readonly input: CashLegInput;
  readonly activityText: InvestmentCashLegText;
}

/**
 * The plain row in the cash account that carries a trade's cash. It is not
 * a transfer, holds no category (spec 11.4: the file's category is on the
 * investment row and its lines), and takes Money's payee when the file
 * recorded one, the activity label otherwise.
 */
export function cashLegRow(
  transaction: MappedInvestmentTransaction,
  context: CashLegRowContext,
): Record<string, unknown> {
  const { input, activityText } = context;
  const symbol = input.symbolByHandle.get(transaction.securityHandle) ?? null;
  const description = transaction.description ?? symbol ?? null;
  // Money's payee, id and name together -- a name with no id, or an id with
  // no name, is half a payee and the register would show whichever half
  // survived.
  const moneyPayeeId =
    transaction.payeeHandle === null
      ? null
      : (input.payeeIdByHandle.get(transaction.payeeHandle) ?? null);
  const moneyPayeeName =
    transaction.payeeHandle === null
      ? null
      : (input.payeeNameByHandle.get(transaction.payeeHandle) ?? null);
  const hasMoneyPayee = moneyPayeeId !== null && moneyPayeeName !== null;
  return {
    id: context.id,
    userId: context.userId,
    accountId: context.accountId,
    transactionDate: transaction.transactionDate,
    amount: roundMoney(
      transaction.cashAmount,
      input.moneyPlaces?.get(transaction.currencyCode) ?? FIAT_MONEY_DECIMALS,
    ),
    // The cash amount is in the account's currency (`currencyCode`,
    // `exchangeRate: 1`); the label's figures are in the security's.
    currencyCode: transaction.currencyCode,
    exchangeRate: 1,
    status: transaction.status,
    // Money's payee wins when there is one -- it is what the user recorded.
    // The synthesized label is the fallback, not an override, so nothing the
    // file carried is replaced by generated text; and it is an unlinked name,
    // exactly as the native and QIF paths write it.
    payeeId: hasMoneyPayee ? moneyPayeeId : null,
    payeeName: hasMoneyPayee ? moneyPayeeName : activityText.payeeName,
    categoryId: null,
    // Only an unlabelled row takes the swap: Money's own payee stays.
    description: hasMoneyPayee
      ? description
      : (activityText.description ?? description),
    isSplit: false,
    isTransfer: false,
    linkedTransactionId: null,
  };
}

/**
 * The rows that keep the cash of refused option rows
 * (`RefusedOptionRows.keptCash`): each an ordinary deposit or withdrawal in
 * its cash account with the trade's tags, and no investment row linking it.
 * A row whose cash account was not imported has none, as for a trade that is
 * written.
 */
export function keptCashRows(
  keptCash: readonly MappedInvestmentTransaction[],
  context: {
    readonly userId: string;
    readonly input: CashLegInput;
    readonly activityTextFor: (
      transaction: MappedInvestmentTransaction,
    ) => InvestmentCashLegText;
  },
): {
  rows: Record<string, unknown>[];
  tagLinks: TagLink[];
  accountIds: ReadonlySet<string>;
} {
  const rows: Record<string, unknown>[] = [];
  const tagLinks: TagLink[] = [];
  const accountIds = new Set<string>();
  for (const transaction of keptCash) {
    const accountId =
      transaction.cashAccountKey === null
        ? undefined
        : context.input.accountIdByKey.get(transaction.cashAccountKey);
    if (accountId === undefined) continue;
    const id = randomUUID();
    accountIds.add(accountId);
    rows.push(
      cashLegRow(transaction, {
        id,
        userId: context.userId,
        accountId,
        input: context.input,
        activityText: context.activityTextFor(transaction),
      }),
    );
    for (const tagId of tagIdsFor(
      transaction.tagHandles,
      context.input.tagIdByHandle,
    )) {
      tagLinks.push({ rowId: id, tagId });
    }
  }
  return { rows, tagLinks, accountIds };
}
