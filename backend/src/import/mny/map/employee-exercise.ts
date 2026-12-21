import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { employeeExerciseAdjustment } from "../../../securities/employee-option-write";
import { roundMoney, roundToDecimals } from "../../../common/round.util";
import {
  MappedInvestmentTransaction,
  MappedSecurities,
} from "../model/mny-import-model";
import { JournalIds } from "./replay-order";

/**
 * Money Plus's employee "Exercise & Sell" (`act` 19), rebuilt as the
 * same-day-sale employee exercise Monize writes from Employee options
 * (`docs/specs/stock-options.md` section 8; the maintainer's decision of
 * 2026-12-20, issue #3166).
 *
 * It is the only employee exercise Money offers. Measured on the options
 * sample, the row sits on the grant with `TRN_INV.qty` the options exercised
 * and `dPrice` the sale price, and its cash, `qty x (dPrice - strike)` less any
 * commission, is paired through `TRN_XFER` with the grant account's cash.
 * Money records no trade of the underlying. Monize's group is the
 * `OPTION_EXERCISE` row on the grant (the units, the strike as price, total 0,
 * linked to the BUY), a BUY of the units at the strike whose
 * `basis_adjustment` is the spread (NSO) or 0 (ISO), and a SELL at the sale
 * price carrying the commission and a `basis_adjustment` of 0, both legs in the
 * grant's own investment account and linked to the `OPTION_EXERCISE` row, as
 * `EmployeeOptionsService.exercise` writes them. The BUY takes the row's
 * second journal id and the SELL its third, so the purchase replays ahead of
 * the sale it funds, as phase 4's millisecond stamps order them.
 *
 * The sale's total is Money's own cash plus the purchase's (INV-TRADE-001: the
 * executed total is the fact), so the two cash legs net to exactly the amount
 * Money moved. A row Money did not pair with cash writes no cash leg on
 * either (the unlinked-trade rule, `mapInvestments`).
 */

export interface EmployeeExerciseInput {
  /** The row as `mapOne` mapped it: the `OPTION_EXERCISE` on the grant. */
  readonly exercise: MappedInvestmentTransaction;
  /** `TRN.amt` of Money's row: what was paid, so negative for cash in. */
  readonly amount: number;
  /** `TRN_INV.dPrice`: the sale price. */
  readonly salePrice: number | null;
  readonly securities: MappedSecurities;
  readonly ids: JournalIds;
  /** Money paired the row with cash (`TRN_XFER`). */
  readonly cashLinked: boolean;
  /** The grant account's cash sleeve; null when it has none. */
  readonly cashAccountKey: string | null;
}

/**
 * The group's three rows, or null when the file does not hold what the
 * rebuild needs (the grant's strike or underlying, a sale price, units, a
 * positive sale, the underlying in the account's currency); the row then stays
 * the record-only `OPTION_EXERCISE` it maps to.
 */
export function employeeExerciseRows(
  input: EmployeeExerciseInput,
): MappedInvestmentTransaction[] | null {
  const { exercise, ids } = input;
  const terms = input.securities.byHandle.get(
    exercise.securityHandle,
  )?.optionTerms;
  const strike = terms?.strikePrice ?? null;
  const underlying =
    terms?.underlyingHandle === null || terms?.underlyingHandle === undefined
      ? undefined
      : input.securities.byHandle.get(terms.underlyingHandle);
  const units = exercise.quantity;
  const salePrice = input.salePrice;
  if (
    strike === null ||
    !(strike > 0) ||
    underlying === undefined ||
    units === null ||
    salePrice === null ||
    !(salePrice > 0) ||
    ids.legId === undefined ||
    exercise.handle === null ||
    underlying.currencyCode !== exercise.currencyCode
  ) {
    return null;
  }

  const buyTotal = roundMoney(units * strike);
  const commission = exercise.commission;
  // Money's own cash for the exercise, signed as the account sees it.
  const moneyCash =
    input.amount !== 0
      ? roundMoney(-input.amount)
      : roundMoney(units * (salePrice - strike) - commission);
  const sellTotal = roundMoney(moneyCash + buyTotal);
  if (!(sellTotal > 0)) {
    return null;
  }

  const cashOf = (amount: number) => (input.cashLinked ? amount : 0);
  const leg = (
    id: string,
    action: InvestmentAction.BUY | InvestmentAction.SELL,
    fields: Pick<
      MappedInvestmentTransaction,
      "price" | "commission" | "totalAmount" | "cashAmount" | "basisAdjustment"
    >,
  ): MappedInvestmentTransaction => ({
    ...exercise,
    ...fields,
    id,
    handle: null,
    sourceHandle: exercise.handle as number,
    securityHandle: underlying.handle,
    securityCurrencyCode: underlying.currencyCode,
    action,
    quantity: units,
    accruedInterest: 0,
    exchangeRate: 1,
    cashAccountKey: fields.cashAmount === 0 ? null : input.cashAccountKey,
    fundingAccountKey: null,
    cashTransactionId: null,
    transactionSplitId: null,
    incomeCategoryHandle: null,
    charges: undefined,
    linkedInvestmentId: exercise.id,
    exerciseLeg: true,
  });

  const buy = leg(ids.companionId, InvestmentAction.BUY, {
    price: strike,
    commission: 0,
    totalAmount: buyTotal,
    cashAmount: cashOf(-buyTotal),
    basisAdjustment: employeeExerciseAdjustment(
      terms?.optionTaxKind === "ISO" ? "ISO" : "NSO",
      units,
      salePrice,
      strike,
    ),
  });
  const sell = leg(ids.legId, InvestmentAction.SELL, {
    price: roundToDecimals(salePrice, 6),
    commission,
    totalAmount: sellTotal,
    cashAmount: cashOf(sellTotal),
    // A sale's adjustment is a known nothing; NULL would read as unknown.
    basisAdjustment: 0,
  });
  return [
    {
      ...exercise,
      price: strike,
      commission: 0,
      totalAmount: 0,
      cashAmount: 0,
      cashAccountKey: null,
      charges: undefined,
      linkedInvestmentId: buy.id,
    },
    buy,
    sell,
  ];
}
