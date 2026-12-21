import {
  InvestmentAction,
  InvestmentTransaction,
} from "../../../securities/entities/investment-transaction.entity";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import {
  exerciseAdjustmentFor,
  stockLegActionFor,
} from "../../../securities/option-exercise.util";
import { replayPositionBasis } from "../../../securities/position-basis-replay";
import { roundMoney, roundToDecimals } from "../../../common/round.util";
import {
  MappedInvestmentTransaction,
  MappedSecurities,
  MappedSecurity,
} from "../model/mny-import-model";
import { MnyWarning, MnyWarningRow } from "../model/mny-warnings";
import { orderForReplay } from "./replay-order";

/**
 * Money's exercise of a traded option, rebuilt as Monize's EXERCISE or
 * ASSIGNMENT (`docs/specs/stock-options.md` 7.2; the maintainer's decision of
 * 2026-12-20, issue #3166).
 *
 * Money Plus has no code for an exercise. Measured on the options sample, it
 * writes two ordinary rows on the same date in the same account, neither
 * linked to cash (no `TRN_XFER`, no `LOT` between them): a close of the option
 * (`act` 37 for a held one, 39 for a written one) at the option's per-unit
 * basis, and a purchase or sale (`act` 1 / 2) of the underlying of the same
 * units at the strike plus or minus that price. Its memo says so in the
 * user's language, so the pair is recognised by that shape alone, never by the
 * memo.
 *
 * Money carries the premium into the stock's price, and for a written put it
 * adds the premium to the cost where the spec subtracts it (5,199.40 against
 * 4,800.65 in the sample). The rebuilt pair is the spec's: the option leg
 * closes the units at the strike and moves nothing, the stock leg trades at the
 * strike with the fees of both rows, and its `basis_adjustment` is what the
 * option leg relieved, read by the one replay every fold shares
 * (`replayPositionBasis`, as `optionExerciseRelief` reads it after the write,
 * where `syncExerciseBasisAdjustments` re-derives it). Each rebuilt pair is
 * named in one `optionExerciseRebuilt` warning whose detail is Money's figure
 * and Monize's. A pair that does not match stays the two rows Money wrote.
 */

/** Money rounds both prices to the cent's tenth (3.507, 63.507 in the sample). */
const PRICE_TOLERANCE = 0.001 + 1e-9;

/** `basis_adjustment` is `NUMERIC(24, 8)`. */
const ADJUSTMENT_DECIMALS = 8;

const QUANTITY_EPSILON = 1e-8;

/** The option close that ends each kind of position, and what replaces it. */
const EXERCISE_FOR_CLOSE: ReadonlyMap<InvestmentAction, InvestmentAction> =
  new Map([
    [InvestmentAction.SELL_TO_CLOSE, InvestmentAction.EXERCISE],
    [InvestmentAction.BUY_TO_CLOSE, InvestmentAction.ASSIGNMENT],
  ]);

export interface RebuildExercisePairsInput {
  readonly transactions: readonly MappedInvestmentTransaction[];
  readonly securities: MappedSecurities;
  /** `TRN.htrn` of every row Money paired with cash (`TRN_XFER`). */
  readonly cashLinkedHandles: ReadonlySet<number>;
  /** The flagged row a warning points at, from the stock leg's `TRN` row. */
  readonly warningRowFor: (handle: number) => MnyWarningRow | undefined;
}

export interface RebuiltExercisePairs {
  readonly transactions: MappedInvestmentTransaction[];
  readonly warnings: MnyWarning[];
}

interface TradedOption {
  readonly security: MappedSecurity;
  readonly underlyingHandle: number;
  readonly strike: number;
  readonly right: "CALL" | "PUT";
}

function tradedOption(
  securities: MappedSecurities,
  handle: number,
): TradedOption | null {
  const security = securities.byHandle.get(handle);
  const terms = security?.optionTerms;
  if (
    !security ||
    security.securityType !== "OPTION" ||
    !terms ||
    terms.underlyingHandle === null ||
    terms.optionRight === null ||
    terms.strikePrice === null ||
    !(terms.strikePrice > 0)
  ) {
    return null;
  }
  return {
    security,
    underlyingHandle: terms.underlyingHandle,
    strike: terms.strikePrice,
    right: terms.optionRight,
  };
}

function unlinked(
  row: MappedInvestmentTransaction,
  cashLinkedHandles: ReadonlySet<number>,
): boolean {
  return row.handle !== null && !cashLinkedHandles.has(row.handle);
}

/**
 * True when `stock` is the underlying's half of Money's exercise of the
 * option close `close`: the same account and date, the same units, no cash
 * link, the stock leg's direction, and a price of the strike plus or minus the
 * close's price to Money's rounding.
 */
function matchesStockHalf(
  close: MappedInvestmentTransaction,
  stock: MappedInvestmentTransaction,
  option: TradedOption,
  stockAction: InvestmentAction,
  cashLinkedHandles: ReadonlySet<number>,
): boolean {
  if (
    stock.action !== stockAction ||
    !unlinked(stock, cashLinkedHandles) ||
    stock.status === TransactionStatus.VOID ||
    stock.securityHandle !== option.underlyingHandle ||
    stock.accountKey !== close.accountKey ||
    stock.transactionDate !== close.transactionDate ||
    stock.securityCurrencyCode !== close.securityCurrencyCode ||
    stock.quantity === null ||
    close.quantity === null ||
    Math.abs(stock.quantity - close.quantity) > QUANTITY_EPSILON ||
    stock.price === null ||
    close.price === null
  ) {
    return false;
  }
  return (
    Math.abs(stock.price - (option.strike + close.price)) <= PRICE_TOLERANCE ||
    Math.abs(stock.price - (option.strike - close.price)) <= PRICE_TOLERANCE
  );
}

/**
 * What `exercise` relieved from its option position, replayed over the mapped
 * rows of the option as the written rows will replay (one instant, journal
 * ids, share transfers already paired), in the option's own currency. Null
 * when the replay does not know it.
 */
function relievedBy(
  rows: readonly MappedInvestmentTransaction[],
  exercise: MappedInvestmentTransaction,
): number | null {
  const instant = new Date(0);
  // Every account's rows of the option: a paired transfer hands the
  // destination the basis its source gave up, so the source's rows must be
  // replayed too (`pairShareTransfers` runs first).
  const position = orderForReplay(
    rows.filter(
      (row) =>
        row.securityHandle === exercise.securityHandle &&
        row.status !== TransactionStatus.VOID,
    ),
  ).map(
    (row) =>
      ({
        id: row.id,
        accountId: row.accountKey,
        securityId: String(row.securityHandle),
        fundingAccountId: null,
        action: row.action,
        transactionDate: row.transactionDate,
        createdAt: instant,
        quantity: row.quantity,
        price: row.price,
        commission: row.commission,
        totalAmount: row.totalAmount,
        exchangeRate: row.exchangeRate,
        linkedTransactionId: row.linkedInvestmentId,
        exerciseLeg: row.exerciseLeg === true,
        basisAdjustment: row.basisAdjustment ?? null,
        status: row.status,
        security: { currencyCode: row.securityCurrencyCode },
      }) as unknown as InvestmentTransaction,
  );
  const { steps } = replayPositionBasis(position, {
    settlement: { own: new Map(), brokerage: new Map() },
    orphanTransferIn: "own_row",
    inSecurityCurrency: true,
  });
  for (const [row, step] of steps) {
    if (row.id === exercise.id) return step.exerciseRelieved ?? null;
  }
  return null;
}

function amountText(value: number): string {
  return roundMoney(value).toFixed(2);
}

export function rebuildOptionExercisePairs(
  input: RebuildExercisePairsInput,
): RebuiltExercisePairs {
  let rows = orderForReplay(input.transactions);
  const warnings: MnyWarning[] = [];
  const claimed = new Set<string>();

  for (const close of [...rows]) {
    const exerciseAction = EXERCISE_FOR_CLOSE.get(close.action);
    if (
      exerciseAction === undefined ||
      claimed.has(close.id) ||
      close.status === TransactionStatus.VOID ||
      !unlinked(close, input.cashLinkedHandles)
    ) {
      continue;
    }
    const option = tradedOption(input.securities, close.securityHandle);
    if (option === null) continue;
    const stockAction = stockLegActionFor(exerciseAction, option.right);
    const stock = rows.find(
      (candidate) =>
        !claimed.has(candidate.id) &&
        matchesStockHalf(
          close,
          candidate,
          option,
          stockAction,
          input.cashLinkedHandles,
        ),
    );
    if (stock === undefined) continue;
    claimed.add(close.id);
    claimed.add(stock.id);

    const units = close.quantity as number;
    const exercise: MappedInvestmentTransaction = {
      ...close,
      action: exerciseAction,
      price: option.strike,
      commission: 0,
      totalAmount: 0,
      exchangeRate: 1,
      cashAmount: 0,
      cashAccountKey: null,
      incomeCategoryHandle: null,
      charges: undefined,
      linkedInvestmentId: stock.id,
    };
    const relieved = relievedBy(
      rows.map((row) => (row.id === close.id ? exercise : row)),
      exercise,
    );
    const adjustment = exerciseAdjustmentFor(relieved, option.right);
    const basisAdjustment =
      adjustment === null
        ? null
        : roundToDecimals(adjustment, ADJUSTMENT_DECIMALS);
    // Both rows' fees are the stock trade's: the option leg carries none.
    const commission = roundMoney(stock.commission + close.commission);
    const gross = units * option.strike;
    const totalAmount = roundMoney(
      stockAction === InvestmentAction.BUY
        ? gross + commission
        : gross - commission,
    );
    const stockLeg: MappedInvestmentTransaction = {
      ...stock,
      price: option.strike,
      commission,
      totalAmount,
      // Neither row moved cash in Money, so the stock leg moves none either.
      cashAmount: 0,
      cashAccountKey: null,
      charges: undefined,
      linkedInvestmentId: close.id,
      exerciseLeg: true,
      basisAdjustment,
      asMoneyWrote: {
        price: stock.price,
        commission: stock.commission,
        totalAmount: stock.totalAmount,
        charges: stock.charges,
        basisAdjustment: stock.basisAdjustment,
        exerciseLeg: stock.exerciseLeg === true,
      },
    };
    rows = rows.map((row) =>
      row.id === close.id ? exercise : row.id === stock.id ? stockLeg : row,
    );

    // Money's cost of the stock (or its proceeds), then Monize's: the
    // strike's total plus what the option relieved. The detail is every
    // flagged row's own and is shown untranslated, so it is the two bare
    // figures; the summary samples (five at most) name the option and date.
    const figures = [
      amountText(stock.totalAmount),
      ...(basisAdjustment === null
        ? []
        : [amountText(totalAmount + basisAdjustment)]),
    ];
    const flagged =
      stock.handle === null ? undefined : input.warningRowFor(stock.handle);
    warnings.push({
      code: "optionExerciseRebuilt",
      subject: `${option.security.name} ${close.transactionDate}`,
      detail: figures.join(" / "),
      ...(flagged ? { row: flagged } : {}),
    });
  }

  return { transactions: rows, warnings };
}
