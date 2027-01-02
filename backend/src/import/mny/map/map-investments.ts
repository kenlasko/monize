import {
  actionTakesIncomeCategory,
  isCashDistribution,
} from "../../../securities/investment-charges.util";
import { AccountSubType } from "../../../accounts/entities/account.entity";
import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "../../../securities/entities/investment-transaction-charge.entity";
import {
  baseInvestmentAction,
  OPTION_EVENT_ACTIONS,
} from "../../../securities/investment-replay.util";
import {
  disposalCashAmount,
  proceedsExcludingAccruedInterest,
  supportsAccruedInterest,
} from "../../../securities/accrued-interest.util";
import { roundMoney, roundToDecimals } from "../../../common/round.util";
import { roundFxRate } from "../../../common/fx-entry.util";
import {
  DatedRate,
  FxObservationLookup,
  resolveFxRate,
} from "../../../common/time-series/fx-rate-resolver";
import { derivePriceFromTotal } from "../../../securities/investment-amount.util";
import {
  MappedAccounts,
  MappedInvestmentTransaction,
  MappedInvestments,
  MappedSecurities,
  MnyMarketRates,
  MnyRateGap,
} from "../model/mny-import-model";
import {
  billTemplateHandles,
  decodeReference,
  isRecurrenceTemplate,
  isUnpostedRow,
  mapTransactionStatus,
} from "../model/mny-model";
import {
  hasInvestmentDetail,
  MNY_ACTION,
  isUnconfirmedInvestmentAction,
  mapInvestmentAction,
} from "../model/mny-actions";
import { MnyFileFormat } from "../model/mny-money99";
import { MnyBill, MnyTransaction } from "../model/mny-rows";
import { MnyWarning, MnyWarningRow } from "../model/mny-warnings";
import { MnyInvestmentData } from "../tables/read-investments";
import {
  amountHeldPositions,
  limitSalesToHeld,
  moneyPosition,
} from "./amount-held-positions";
import { referencedTradeCategories } from "./investment-cash";
import { cashKeyByAccountKey, MnyFileCurrencies } from "./map-reference";
import { accountFxLookups, recordedRate } from "./recorded-trade-rate";
import { transactionTagHandles } from "./map-classifications";
import { MnyTransactionData } from "../tables/read-transactions";
import { ExchangeRateRow } from "../writers/write-prices";
import { JournalIds, moneyJournalIds, orderForReplay } from "./replay-order";
import { employeeExerciseRows } from "./employee-exercise";
import { rebuildOptionExercisePairs } from "./option-exercise-pairs";
import { closeExpiredPositions } from "./option-expiries";
import { mapSecuritySplits } from "./security-splits";
import { interestLegCategories, placeTradeCategory } from "./trade-category";

/**
 * `TRN` rows carrying a security, mapped onto Monize investment transactions.
 *
 * Every rule here answers a specific way PR #192 corrupted positions (issue 4 in
 * the design's assessment table):
 *
 * - **Driven from `TRN`, not `TRN_INV`.** A cash dividend (`act` 4) has no
 *   `TRN_INV` row at all, so iterating the detail table dropped every one of
 *   them. Investment rows are identified by carrying a security, never by their
 *   action code -- `act = 0` is BUY and is indistinguishable from a plain
 *   payment by code alone.
 * - **`act` 16 is REMOVE_SHARES, never SELL.** It closes lots without a sale, so
 *   mapping it to SELL both invented proceeds and corrupted average cost.
 * - **Quantity is always positive.** `TRN_INV.qty` is stored positive and
 *   direction comes only from the action; inferring it from a sign is what
 *   produced negative positions.
 * - **`SEC_SPLIT` is *not* applied to positions.** See `mapSecuritySplits`
 *   (`map/security-splits.ts`): Money does not adjust its own share counts for
 *   those rows, and adjusting ours makes the import disagree with the file it
 *   came from. They become the security's split history instead.
 *
 * Nothing here touches the database, and no code is guessed: an action outside
 * the known set is skipped and counted, and an action whose meaning is inferred
 * or reported rather than measured here (`MNY_UNCONFIRMED_ACTIONS`) carries a
 * warning on every row it maps.
 */

/** Quantities are `decimal(20,8)`; ratios and share counts round to match. */
const QUANTITY_DECIMALS = 8;

/** Prices are `decimal(20,6)`. */
const PRICE_DECIMALS = 6;

/** Shares move and no money changes hands, so the transaction has no value. */
const ZERO_TOTAL_ACTIONS: ReadonlySet<InvestmentAction> = new Set([
  InvestmentAction.ADD_SHARES,
  InvestmentAction.REMOVE_SHARES,
  InvestmentAction.TRANSFER_IN,
  InvestmentAction.TRANSFER_OUT,
  InvestmentAction.SPLIT,
  // An option event records history and moves neither cash nor shares.
  ...OPTION_EVENT_ACTIONS,
  // A traded option's expiry, exercise and assignment close units at no
  // value; an exercise's stock leg pays (`docs/specs/stock-options.md` 7).
  InvestmentAction.EXPIRATION,
  InvestmentAction.EXERCISE,
  InvestmentAction.ASSIGNMENT,
]);

const ZERO_CASH_OPTION_EVENTS: ReadonlySet<InvestmentAction> = new Set(
  OPTION_EVENT_ACTIONS,
);

/**
 * Actions that never touch the cash sleeve. A reinvested distribution has a
 * real value but the money buys shares without ever landing as cash, so it has
 * a total and no cash leg.
 */
const NO_CASH_ACTIONS: ReadonlySet<InvestmentAction> = new Set([
  ...ZERO_TOTAL_ACTIONS,
  InvestmentAction.REINVEST,
]);

/** Cash leaves the sleeve; every other cash-moving action pays into it. */
const CASH_OUT_ACTIONS: ReadonlySet<InvestmentAction> = new Set([
  InvestmentAction.BUY,
  InvestmentAction.MISC_EXPENSE,
]);

export interface MapInvestmentsInput {
  readonly transactions: MnyTransactionData;
  readonly investments: MnyInvestmentData;
  readonly accounts: MappedAccounts;
  readonly securities: MappedSecurities;
  /** `BILL` rows, so their template transactions are not imported as postings. */
  readonly bills: readonly MnyBill[];
  /**
   * The file's canonical exchange-rate rows (`resolveExchangeRates`), used to
   * convert a trade of a security quoted in another currency than its account.
   */
  readonly exchangeRates: readonly ExchangeRateRow[];
  /**
   * Rates for the trades `exchangeRates` cannot convert, looked up outside the
   * file. Absent on a first read, which reports what it needs as `rateGaps`.
   */
  readonly marketRates?: MnyMarketRates;
  /** The file's own currencies, which `TRN.dRateToBase` is a rate between. */
  readonly fileCurrencies: MnyFileCurrencies;
  /**
   * Money's category roots (`categoryRootHandles`). A trade filed under one
   * has no category to lose, so it is not reported as losing one.
   */
  readonly categoryRoots: ReadonlySet<number>;
}

interface Context {
  readonly input: MapInvestmentsInput;
  /** `TRN_INV.htrn` -> the detail row, when the file has one. */
  readonly detailByHandle: ReadonlyMap<number, MnyInvestmentDetailValues>;
  /** Brokerage account key -> the cash sleeve that takes its cash legs. */
  readonly cashKeyByAccountKey: ReadonlyMap<string, string>;
  /** Account keys that are brokerage sides, so shares land somewhere real. */
  readonly brokerageKeys: ReadonlySet<string>;
  /** The file's rate observations, for converting a foreign-quoted trade. */
  readonly fxLookupFor: (account: number | null) => FxObservationLookup;
  /** `rateKey` -> a market rate for exactly that pair and date. */
  readonly marketRateByKey: ReadonlyMap<string, number>;
  readonly rateGaps: MnyRateGap[];
  readonly warnings: MnyWarning[];
  /** `TRN.htrn` -> the ids its rows take, handed out in journal order (S1). */
  readonly journalIds: ReadonlyMap<number, JournalIds>;
  /**
   * `TRN.htrn` of every row Money paired with cash: either side of a
   * `TRN_XFER`. Only those move cash in Money (`cashLinkedHandles`).
   */
  readonly cashLinkedHandles: ReadonlySet<number>;
  /** `TRN.htrn` of every row paired with a leg of a split (`splitPaidHandles`). */
  readonly splitPaidHandles: ReadonlySet<number>;
  /** `TRN.htrn` -> the category of its accrued interest's own split leg. */
  readonly interestLegCategories: ReadonlyMap<number, number | null>;
  /** `hacct|hsec` of the positions held by amount (`amountHeldPositions`). */
  readonly amountHeld: ReadonlySet<string>;
  /** `TRN.htrn` of the sales given units by amount, limited after the replay. */
  readonly salesByAmount: Set<number>;
}

/**
 * The rows Money paired with cash: either side of a `TRN_XFER` pair. A Money
 * investment row moves cash only through such a pair -- its `hacctLink` names
 * the cash account and its partner is the cash row. A row with none moves no
 * cash in Money: the options sample's Test Brokerage A (Cash) stands at
 * 19,798.05, which only its two paired trades explain, and an account of the
 * maintainer's file whose 20 unpaired trades leave its cash at 0.00
 * (2026-12-20). In every committed fixture and in the maintainer's file
 * `hacctLink` and `TRN_XFER` agree row for row, and every row an older Money
 * version paired moves cash the same way, so the pairing is read alone.
 */
function cashLinkedHandles(input: MapInvestmentsInput): Set<number> {
  const linked = new Set<number>();
  for (const transfer of input.transactions.transfers) {
    if (transfer.from !== null) linked.add(transfer.from);
    if (transfer.to !== null) linked.add(transfer.to);
  }
  return linked;
}

/**
 * The rows whose cash Money holds as one leg of a split.
 *
 * It is what tells the two ways Money Plus stores a sale with accrued interest
 * apart. A CD redemption's cash is a split of principal and interest, and its
 * `TRN.amt` is the principal leg. A bond sale's cash is one plain row, and its
 * `TRN.amt` is that whole payout, interest included.
 */
function splitPaidHandles(input: MapInvestmentsInput): Set<number> {
  const legs = new Set(input.transactions.splits.map((split) => split.child));
  const paid = new Set<number>();
  for (const { from, to } of input.transactions.transfers) {
    if (from === null || to === null) continue;
    if (legs.has(from)) paid.add(to);
    if (legs.has(to)) paid.add(from);
  }
  return paid;
}

function rateKey(from: string, to: string, date: string): string {
  return `${from}->${to}|${date}`;
}

/**
 * The flagged-row context an investment warning carries, so the review step can
 * point at a transaction the user can find in Money rather than a bare `htrn`.
 */
function warningRow(
  row: MnyTransaction,
  input: MapInvestmentsInput,
): MnyWarningRow {
  return {
    handle: row.handle as number,
    accountKey:
      row.account === null
        ? null
        : (input.accounts.keyByHandle.get(row.account) ?? null),
    date: row.date,
    amount: row.amount,
    payeeHandle: row.payee,
    reference: decodeReference(row.reference),
    memo: row.memo,
  };
}

interface MnyInvestmentDetailValues {
  readonly price: number;
  readonly quantity: number;
  readonly commission: number;
  /** `TRN_INV.amtInt`: accrued interest, paid out with a redemption. */
  readonly interest: number;
}

function indexDetails(
  investments: MnyInvestmentData,
): Map<number, MnyInvestmentDetailValues> {
  const byHandle = new Map<number, MnyInvestmentDetailValues>();
  for (const detail of investments.investmentDetails) {
    if (detail.transaction === null) {
      continue;
    }
    byHandle.set(detail.transaction, {
      price: detail.price,
      quantity: detail.quantity,
      commission: detail.commission,
      interest: detail.interest,
    });
  }
  return byHandle;
}

/**
 * The magnitude of the transaction.
 *
 * `TRN.amt` is Money's own figure and wins where it has one: recomputing from
 * quantity and price would disagree with what Money shows. On `act` 30 it is
 * the gross cash figure including accrued interest. On Money Plus's
 * SELL-shaped redemption it is gross too when one plain row holds the cash, and
 * proceeds when the cash is a split, whose parent carries the gross payout
 * (`splitPaidHandles`). The sign is discarded and taken from the action instead,
 * which is the same rule that governs quantity.
 *
 * Accrued interest included in the row amount is taken back out: it is income,
 * and a redemption's total is proceeds, which is what every realized-gain fold
 * measures against cost basis. It reaches the ledger as the linked INTEREST
 * companion instead.
 */
function totalAmountOf(
  row: MnyTransaction,
  action: InvestmentAction,
  quantity: number | null,
  price: number | null,
  commission: number,
  accruedInterest: number,
  rowAmountIncludesAccruedInterest: boolean,
): number {
  const base = baseInvestmentAction(action);
  if (ZERO_TOTAL_ACTIONS.has(base as InvestmentAction)) {
    return 0;
  }
  if (row.amount !== 0) {
    return rowAmountIncludesAccruedInterest
      ? proceedsExcludingAccruedInterest(Math.abs(row.amount), accruedInterest)
      : roundMoney(Math.abs(row.amount));
  }
  if (quantity === null || price === null) {
    return 0;
  }
  const gross = quantity * price;
  // A cash distribution is on the disposal side: its total is the net that
  // arrived, the gross less its commission (INV-CHARGE-002). Adding it, as an
  // acquisition does, stored a total every income reader would then add the
  // commission to a second time.
  return roundMoney(
    base === InvestmentAction.SELL || isCashDistribution(action)
      ? gross - commission
      : gross + commission,
  );
}

/** Signed impact on the cash sleeve. Direction comes from the action only. */
function cashAmountOf(
  action: InvestmentAction,
  totalAmount: number,
  accruedInterest: number,
): number {
  const base = baseInvestmentAction(action) as InvestmentAction;
  if (NO_CASH_ACTIONS.has(base) || totalAmount === 0) {
    return 0;
  }
  // The interest arrives with the proceeds, in one movement of money.
  const magnitude = disposalCashAmount(totalAmount, accruedInterest);
  return CASH_OUT_ACTIONS.has(base) ? -magnitude : magnitude;
}

/**
 * `act` 12 is Money's Add Shares: its stated value is the cost basis of the
 * units, so the price is `|amt| / qty`. A zero `amt` (a true-up or sub-account
 * transfer, which also carries a zero `dPrice`) stays unpriced rather than
 * inventing a basis.
 */
function contributionPrice(
  row: MnyTransaction,
  quantity: number | null,
): number | null {
  return row.amount === 0 || quantity === null
    ? null
    : Math.abs(row.amount) / quantity;
}

/**
 * The price of a sale or redemption Money stored without one, from its total
 * (INV-TRADE-001: the executed total is the fact, the price derives from it).
 * Money 2000 redeems a bond at par with `TRN_INV.dPrice` empty and the units
 * and the cash both stated; without this the row would show no price at all.
 * Null for any other action, or when the row has no units or no total.
 */
function disposalPrice(
  action: InvestmentAction,
  totalAmount: number,
  quantity: number | null,
  commission: number,
): number | null {
  if (
    baseInvestmentAction(action) !== InvestmentAction.SELL ||
    quantity === null ||
    totalAmount <= 0
  ) {
    return null;
  }
  const derived = derivePriceFromTotal({
    action,
    totalAmount,
    quantity,
    commission,
  });
  return derived === null ? null : positiveOrNull(derived, PRICE_DECIMALS);
}

function positiveOrNull(value: number, decimals: number): number | null {
  const rounded = roundToDecimals(Math.abs(value), decimals);
  return rounded > 0 ? rounded : null;
}

interface TradeFigures {
  readonly action: InvestmentAction;
  readonly quantity: number | null;
  readonly price: number | null;
  /**
   * The price as the file states it, unrounded; null when it states none, and
   * `price` (if any) was worked out from the total.
   */
  readonly statedPrice: number | null;
  readonly commission: number;
  readonly accruedInterest: number;
  readonly totalAmount: number;
}

interface ConvertedFigures extends Omit<
  TradeFigures,
  "action" | "quantity" | "statedPrice"
> {
  readonly exchangeRate: number;
  readonly securityCurrencyCode: string;
}

/**
 * Puts a trade's figures in the security's currency.
 *
 * `TRN.amt` is in the account's currency, while the app reads an investment
 * row's price and total as the security's and its `exchange_rate` as security ->
 * cash account (INV-FX-002). For a security quoted in another currency than its
 * account one rate converts every figure (`convertedFigures`). The rate Money recorded on the trade itself
 * comes first (`recordedRate`, INV-FX-002), then the file's rate for its date
 * (`accountFxLookups`), then a market rate for that date (`MnyMarketRates`), and a warning names
 * every trade converted that last way. With none, the figures stay in the
 * account's currency at rate 1 and a warning says so: 1 there means "no rate
 * found", which is the one reading the rule forbids staying silent about.
 */
function convertToSecurityCurrency(
  row: MnyTransaction,
  figures: TradeFigures,
  accountCurrency: string,
  context: Context,
): ConvertedFigures {
  const unconverted: ConvertedFigures = {
    price: figures.price,
    commission: figures.commission,
    accruedInterest: figures.accruedInterest,
    totalAmount: figures.totalAmount,
    exchangeRate: 1,
    securityCurrencyCode: accountCurrency,
  };
  const security = context.input.securities.byHandle.get(
    row.security as number,
  );
  const securityCurrency = security?.currencyCode ?? "";
  const hasMoney =
    figures.totalAmount > 0 ||
    figures.price !== null ||
    figures.commission > 0 ||
    figures.accruedInterest > 0;
  if (
    !securityCurrency ||
    !accountCurrency ||
    securityCurrency === accountCurrency ||
    !hasMoney
  ) {
    return unconverted;
  }

  const date = row.date as string;
  const own = recordedRate(row, context.input.fileCurrencies);
  if (own?.from === securityCurrency && own.to === accountCurrency) {
    return convertedFigures(figures, own.rate, securityCurrency);
  }
  const resolution = resolveFxRate(
    securityCurrency,
    accountCurrency,
    date,
    context.fxLookupFor(row.account),
  );
  const subject = security?.symbol ?? `hsec=${row.security}`;
  const pair = `${securityCurrency}->${accountCurrency}`;
  const marketRate =
    resolution.status === "resolved"
      ? undefined
      : context.marketRateByKey.get(
          rateKey(securityCurrency, accountCurrency, date),
        );
  if (marketRate !== undefined) {
    context.warnings.push({
      code: "crossCurrencyTradeMarketRate",
      subject,
      detail: `${pair} on ${date}: ${marketRate}`,
      row: warningRow(row, context.input),
    });
  }
  const fileRate = resolution.status === "resolved" ? resolution.rate : null;
  const foundRate = fileRate ?? marketRate ?? null;
  if (foundRate === null) {
    context.rateGaps.push({
      from: securityCurrency,
      to: accountCurrency,
      date,
    });
    // A provider that did not answer is not the same as a rate that does not
    // exist: the first is worth trying again later.
    const unanswered =
      context.input.marketRates?.unanswered.has(pair) === true
        ? "; provider_unanswered"
        : "";
    context.warnings.push({
      code: "crossCurrencyTradeUnconverted",
      subject,
      detail: `${pair} on ${date}: ${resolution.reason}${unanswered}`,
      row: warningRow(row, context.input),
    });
    return unconverted;
  }

  return convertedFigures(figures, roundFxRate(foundRate), securityCurrency);
}

/**
 * A trade's figures in the security's currency.
 *
 * The total is converted as the fact it is (INV-TRADE-001), and so is the price
 * Money stored, as a same-currency trade keeps both: on some rows the units
 * times the price is not Money's total (CD-09 of the regression file), and
 * deriving the price there gives one Money never showed. It is derived from the
 * converted total only when the file states none.
 *
 * Every figure is divided by the rate as stored, because an edit works the cash
 * out again as the total times that rate. The total is rounded to four places
 * first, so the cash comes back to within 0.00005 times the rate: to the cent
 * for a security -> account rate up to about 100, not for a larger one.
 */
function convertedFigures(
  figures: TradeFigures,
  exchangeRate: number,
  securityCurrencyCode: string,
): ConvertedFigures {
  const totalAmount = roundMoney(figures.totalAmount / exchangeRate);
  const commission = roundMoney(figures.commission / exchangeRate);
  return {
    price:
      figures.statedPrice === null
        ? disposalPrice(
            figures.action,
            totalAmount,
            figures.quantity,
            commission,
          )
        : positiveOrNull(figures.statedPrice / exchangeRate, PRICE_DECIMALS),
    commission,
    accruedInterest: roundMoney(figures.accruedInterest / exchangeRate),
    totalAmount,
    exchangeRate,
    securityCurrencyCode,
  };
}

/**
 * True for a Money 97-99 purchase that records an amount and no units: a CD,
 * which Money 99 buys by amount. Its `TRN_INV` row carries neither `qty` nor
 * `dPrice` (measured on the one in the Money 99 template file; it opens no
 * `LOT` either), and a CD in a real Money 99 file had no `TRN_INV` row at all.
 * Money 99 cannot record a share purchase without a quantity, so a purchase
 * with none is never a share purchase.
 *
 * Money Plus stores the same purchase as units of 1 (`sample-cd-redemption.mny`
 * buys its CD as 5,000 at 1), and that is the shape it imports as: without
 * units it would be a holding of nothing that cost the amount.
 */
function isPurchaseByAmount(
  row: MnyTransaction,
  action: InvestmentAction,
  quantity: number | null,
  price: number | null,
  format: MnyFileFormat,
): boolean {
  return (
    format === "jet3" &&
    action === InvestmentAction.BUY &&
    quantity === null &&
    price === null &&
    row.amount !== 0
  );
}

/**
 * True for interest reinvested in, or a sale out of, a position Money 97-99
 * holds by amount: the row states no units either, and takes the same units of
 * 1 its purchase did.
 */
function isLaterTradeByAmount(
  row: MnyTransaction,
  action: InvestmentAction,
  quantity: number | null,
  price: number | null,
  amountHeld: ReadonlySet<string>,
): boolean {
  return (
    (action === InvestmentAction.SELL ||
      action === InvestmentAction.REINVEST_INTEREST) &&
    quantity === null &&
    price === null &&
    row.amount !== 0 &&
    amountHeld.has(moneyPosition(row))
  );
}

/**
 * Units of 1 for a trade made by amount: its value before commission, which an
 * acquisition's total includes and a sale's total is already net of. Null when
 * nothing is left.
 */
function unitsByAmount(
  action: InvestmentAction,
  totalAmount: number,
  commission: number,
): number | null {
  const principal = roundMoney(
    action === InvestmentAction.SELL
      ? totalAmount + commission
      : totalAmount - commission,
  );
  return principal > 0 ? roundToDecimals(principal, QUANTITY_DECIMALS) : null;
}

function mapOne(
  row: MnyTransaction,
  accountKey: string,
  action: InvestmentAction,
  context: Context,
): MappedInvestmentTransaction[] {
  const handle = row.handle as number;
  const detail = context.detailByHandle.get(handle);
  const { format, actionCodes } = context.input.transactions;

  const quantity = detail
    ? positiveOrNull(detail.quantity, QUANTITY_DECIMALS)
    : null;
  const filePrice =
    action === InvestmentAction.ADD_SHARES &&
    actionCodes === "moneyPlus" &&
    row.action === MNY_ACTION.CONTRIBUTION
      ? contributionPrice(row, quantity)
      : (detail?.price ?? null);
  // Money's 0 is a price it did not record.
  const statedPrice = filePrice ? Math.abs(filePrice) : null;
  const price =
    statedPrice === null ? null : positiveOrNull(statedPrice, PRICE_DECIMALS);
  const commission = detail ? roundMoney(Math.abs(detail.commission)) : 0;
  const byAmount =
    isPurchaseByAmount(row, action, quantity, price, format) ||
    isLaterTradeByAmount(row, action, quantity, price, context.amountHeld);

  if (
    !detail &&
    !byAmount &&
    hasInvestmentDetail(row.action, actionCodes) &&
    // An option event moves nothing a missing detail could lose.
    !ZERO_CASH_OPTION_EVENTS.has(action)
  ) {
    // The cash figure on the TRN row is still real, so the row imports without
    // a share movement rather than being dropped or having one invented.
    context.warnings.push({
      code: "missingInvestmentDetail",
      subject: `htrn=${handle}`,
      detail: `act=${row.action}`,
      row: warningRow(row, context.input),
    });
  }

  const detailInterest = detail ? roundMoney(Math.abs(detail.interest)) : 0;
  // Money Plus can store a register activity displayed as "Redeem CD/Bond" as
  // SELL when its cash payout is split into principal and accrued interest.
  const mappedAction =
    action === InvestmentAction.SELL && detailInterest > 0
      ? InvestmentAction.REDEEM
      : action;
  const accruedInterest = supportsAccruedInterest(mappedAction)
    ? detailInterest
    : 0;
  const totalAmount = totalAmountOf(
    row,
    mappedAction,
    quantity,
    price,
    commission,
    accruedInterest,
    supportsAccruedInterest(action) ||
      (context.cashLinkedHandles.has(handle) &&
        !context.splitPaidHandles.has(handle)),
  );
  // A distribution the row gives no amount for, whose commission is above
  // the shares times the price, would deposit a negative net: charges above
  // what it paid, which no write accepts (INV-CHARGE-002, spec 7.3). The row
  // is skipped and named rather than imported as money leaving the account.
  if (isCashDistribution(mappedAction) && totalAmount < 0) {
    context.warnings.push({
      code: "chargesExceedGross",
      subject: `htrn=${handle}`,
      detail: `commission=${commission}`,
      row: warningRow(row, context.input),
    });
    return [];
  }
  // The cash leg settles in the account's currency, so it is worked out from
  // the account-currency total before any conversion into the security's. A
  // row Money did not pair with cash moved none, whatever its action
  // (`cashLinkedHandles`; the maintainer's decision, issue #3166).
  const cashAmount = context.cashLinkedHandles.has(handle)
    ? cashAmountOf(mappedAction, totalAmount, accruedInterest)
    : 0;
  const tradePrice =
    price ?? disposalPrice(mappedAction, totalAmount, quantity, commission);
  const ids = context.journalIds.get(handle) as JournalIds;
  const id = ids.id;
  const currencyCode =
    context.input.accounts.currencyByHandle.get(row.account as number) ?? "";
  // An other expense is its charges: the whole amount is one fee line,
  // under the row's category (`docs/specs/money-investment-activities.md`).
  const isExpense = mappedAction === InvestmentAction.MISC_EXPENSE;
  const converted = convertToSecurityCurrency(
    row,
    {
      action: mappedAction,
      quantity,
      price: tradePrice,
      statedPrice,
      commission: isExpense ? totalAmount : commission,
      accruedInterest,
      totalAmount,
    },
    currencyCode,
    context,
  );
  const status = mapTransactionStatus(row.clearedStatus, row.flags);
  const companionId = accruedInterest > 0 ? ids.companionId : null;
  const units = byAmount
    ? unitsByAmount(action, converted.totalAmount, converted.commission)
    : null;
  if (units !== null && action === InvestmentAction.SELL) {
    context.salesByAmount.add(handle);
  }

  // The row's category is its income category where the action takes one
  // (`docs/specs/investment-charges.md` 7.4). On a trade that moves cash it
  // sat on the cash row, which holds none from now on (11.4): a redemption's
  // interest category goes to its accrued interest, Money's own Capital Gains
  // on a closing trade is noted as the default it is, and any other is
  // reported as left off (`placeTradeCategory`). One on a row that moves no
  // cash (an added share) was never held anywhere, and still is not.
  const takesIncomeCategory = actionTakesIncomeCategory(mappedAction);
  const ownCategory =
    row.category !== null && !context.input.categoryRoots.has(row.category)
      ? row.category
      : null;
  const legCategory = context.interestLegCategories.get(handle) ?? null;
  const placed = placeTradeCategory({
    category: ownCategory,
    action: mappedAction,
    paysInterest: companionId !== null,
    interestLegCategory:
      legCategory !== null && !context.input.categoryRoots.has(legCategory)
        ? legCategory
        : null,
  });
  if (
    placed.leftOff !== "nothing" &&
    !takesIncomeCategory &&
    !isExpense &&
    cashAmount !== 0
  ) {
    context.warnings.push({
      code:
        placed.leftOff === "default"
          ? "defaultGainCategoryNotHeld"
          : "investmentCategoryNotHeld",
      subject: `htrn=${handle}`,
      detail: mappedAction,
      row: warningRow(row, context.input),
    });
  }

  const redemption: MappedInvestmentTransaction = {
    id,
    handle,
    accountKey,
    cashAccountKey:
      cashAmount === 0
        ? null
        : (context.cashKeyByAccountKey.get(accountKey) ?? null),
    // Both null here, and rewritten by `applyInvestmentCashSources` for the
    // trades Money paired with a banking row: this mapper runs before the
    // transaction mapper and cannot yet know which those are.
    fundingAccountKey: null,
    cashTransactionId: null,
    transactionSplitId: null,
    securityHandle: row.security as number,
    action: mappedAction,
    transactionDate: row.date as string,
    quantity: units ?? quantity,
    price: units === null ? converted.price : 1,
    commission: converted.commission,
    accruedInterest: converted.accruedInterest,
    ...(converted.securityCurrencyCode === currencyCode
      ? {}
      : { cashAccruedInterest: accruedInterest }),
    totalAmount: converted.totalAmount,
    currencyCode,
    securityCurrencyCode: converted.securityCurrencyCode,
    // security -> cash account. 1 for a same-currency trade, which is every
    // trade whose security is quoted in its account's currency; a trade of a
    // foreign-quoted security carries its own or the file's rate, and one with
    // no rate stays at 1 with a warning. An adopted funding row can still replace it.
    exchangeRate: converted.exchangeRate,
    cashAmount,
    status,
    payeeHandle: row.payee,
    incomeCategoryHandle: takesIncomeCategory ? row.category : null,
    ...(isExpense
      ? {
          charges: [
            {
              kind: InvestmentChargeKind.FEE,
              amount: converted.commission,
              categoryHandle: row.category,
              memo: null,
            },
          ],
        }
      : {}),
    description: row.memo,
    linkedInvestmentId: companionId,
    tagHandles: transactionTagHandles(row),
  };

  if (companionId === null) {
    return [redemption];
  }

  return [
    redemption,
    {
      ...redemption,
      id: companionId,
      // No handle: the companion is not a `TRN` row, so nothing may adopt a
      // banking row on its behalf (`applyInvestmentCashSources` keys on it).
      handle: null,
      action: InvestmentAction.INTEREST,
      quantity: null,
      price: converted.accruedInterest,
      commission: 0,
      incomeCategoryHandle: placed.interestCategory,
      accruedInterest: 0,
      cashAccruedInterest: undefined,
      totalAmount: converted.accruedInterest,
      // The redemption's own cash row carries the interest already.
      cashAccountKey: null,
      cashAmount: 0,
      linkedInvestmentId: id,
    },
  ];
}

/**
 * Turns matching `act` 15 / `act` 16 rows into a linked TRANSFER_IN /
 * TRANSFER_OUT pair.
 *
 * Money records a security moving between accounts as two independent rows: an
 * ADD_SHARES in the destination and a REMOVE_SHARES in the source, with nothing
 * connecting them. They are the same event, so they are matched on date,
 * security and quantity across two different accounts.
 *
 * An unpaired row stays ADD/REMOVE_SHARES and produces **no warning**: that is
 * exactly what Money recorded and the position it produces is identical either
 * way. Opening a portfolio with shares transferred in from a broker is the
 * ordinary case, not an anomaly -- `money2002.mny` alone has 60 of them, which
 * is 60 lines of noise burying the warnings that do mean something.
 */
export function pairShareTransfers(
  transactions: readonly MappedInvestmentTransaction[],
): { transactions: MappedInvestmentTransaction[]; paired: number } {
  const key = (transaction: MappedInvestmentTransaction): string =>
    `${transaction.transactionDate}|${transaction.securityHandle}|${transaction.quantity ?? 0}`;

  const removals = new Map<string, MappedInvestmentTransaction[]>();
  for (const transaction of transactions) {
    if (transaction.action !== InvestmentAction.REMOVE_SHARES) {
      continue;
    }
    const bucket = removals.get(key(transaction)) ?? [];
    removals.set(key(transaction), [...bucket, transaction]);
  }

  /** id -> the id it links to, and the action it becomes. */
  const rewrites = new Map<
    string,
    { action: InvestmentAction; linkedInvestmentId: string }
  >();
  const claimed = new Set<string>();
  let paired = 0;

  for (const addition of transactions) {
    if (
      addition.action !== InvestmentAction.ADD_SHARES ||
      addition.quantity === null
    ) {
      continue;
    }
    const partner = (removals.get(key(addition)) ?? []).find(
      (candidate) =>
        !claimed.has(candidate.id) &&
        candidate.accountKey !== addition.accountKey,
    );
    if (!partner) {
      continue;
    }

    claimed.add(partner.id);
    claimed.add(addition.id);
    rewrites.set(addition.id, {
      action: InvestmentAction.TRANSFER_IN,
      linkedInvestmentId: partner.id,
    });
    rewrites.set(partner.id, {
      action: InvestmentAction.TRANSFER_OUT,
      linkedInvestmentId: addition.id,
    });
    paired += 1;
  }

  const rewritten = transactions.map((transaction) => {
    const rewrite = rewrites.get(transaction.id);
    return rewrite
      ? {
          ...transaction,
          action: rewrite.action,
          linkedInvestmentId: rewrite.linkedInvestmentId,
        }
      : transaction;
  });

  return { transactions: rewritten, paired };
}

/** The canonical rows as the resolver reads them, keyed `from->to`. */
function fxLookupOf(rows: readonly ExchangeRateRow[]): FxObservationLookup {
  const byPair = new Map<string, DatedRate[]>();
  for (const row of rows) {
    const key = `${row.fromCurrency}->${row.toCurrency}`;
    const observations = byPair.get(key);
    const observation = { date: row.rateDate, rate: row.rate };
    if (observations === undefined) {
      byPair.set(key, [observation]);
    } else {
      // Appended in place: a Money file can carry years of daily rates per
      // pair, and copying the array per row would be quadratic in them.
      observations.push(observation);
    }
  }
  return (from, to) => byPair.get(`${from}->${to}`);
}

function buildContext(input: MapInvestmentsInput): Context {
  const brokerageKeys = new Set<string>();
  for (const account of input.accounts.accounts) {
    if (account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE) {
      brokerageKeys.add(account.key);
    }
  }

  const detailByHandle = indexDetails(input.investments);
  return {
    input,
    detailByHandle,
    // Shared with the transaction mapper, which routes transfers into the same
    // sleeve this puts trade cash legs in.
    cashKeyByAccountKey: cashKeyByAccountKey(input.accounts),
    brokerageKeys,
    fxLookupFor: accountFxLookups(
      input.transactions.transactions,
      input.fileCurrencies,
      fxLookupOf(input.exchangeRates),
    ),
    marketRateByKey: new Map(
      (input.marketRates?.rates ?? []).map((market) => [
        rateKey(market.from, market.to, market.date),
        market.rate,
      ]),
    ),
    rateGaps: [],
    warnings: [],
    journalIds: moneyJournalIds(input.transactions.transactions),
    cashLinkedHandles: cashLinkedHandles(input),
    splitPaidHandles: splitPaidHandles(input),
    interestLegCategories: interestLegCategories(
      input.transactions,
      new Map(
        [...detailByHandle].map(([handle, detail]) => [
          handle,
          Math.abs(detail.interest),
        ]),
      ),
    ),
    amountHeld: amountHeldPositions(
      input.transactions,
      input.investments.investmentDetails,
      input.bills,
    ),
    salesByAmount: new Set(),
  };
}

/**
 * `mapOne`'s rows for one `TRN` row, with Money Plus's employee "Exercise &
 * Sell" (`act` 19) rebuilt as the same-day-sale exercise it is
 * (`employeeExerciseRows`); any other row as mapped.
 */
function mapRow(
  row: MnyTransaction,
  accountKey: string,
  action: InvestmentAction,
  context: Context,
): MappedInvestmentTransaction[] {
  const one = mapOne(row, accountKey, action, context);
  if (
    action !== InvestmentAction.OPTION_EXERCISE ||
    context.input.transactions.actionCodes !== "moneyPlus" ||
    one.length !== 1
  ) {
    return one;
  }
  const handle = row.handle as number;
  const rebuilt = employeeExerciseRows({
    exercise: one[0],
    amount: row.amount,
    salePrice: one[0].price,
    securities: context.input.securities,
    ids: context.journalIds.get(handle) as JournalIds,
    cashLinked: context.cashLinkedHandles.has(handle),
    cashAccountKey: context.cashKeyByAccountKey.get(accountKey) ?? null,
  });
  return rebuilt ?? one;
}

export function mapInvestments(input: MapInvestmentsInput): MappedInvestments {
  const context = buildContext(input);
  const warnings = context.warnings;
  const templates = billTemplateHandles(
    input.bills,
    input.transactions.transactions,
  );
  const splitChildren = new Set(
    input.transactions.splits
      .map((split) => split.child)
      .filter((child): child is number => child !== null),
  );

  const mapped: MappedInvestmentTransaction[] = [];
  const rawByHandle = new Map<number, MnyTransaction>();
  let skipped = 0;

  for (const row of input.transactions.transactions) {
    if (
      row.handle === null ||
      row.security === null ||
      splitChildren.has(row.handle) ||
      templates.has(row.handle) ||
      isRecurrenceTemplate(row.frequency) ||
      isUnpostedRow(row.flags)
    ) {
      continue;
    }

    const accountKey =
      row.account === null
        ? null
        : (input.accounts.keyByHandle.get(row.account) ?? null);
    if (accountKey === null) {
      // The account was left out of the import: a choice, not a data problem.
      continue;
    }

    if (row.date === null) {
      skipped += 1;
      warnings.push({
        code: "unusableTransaction",
        subject: `htrn=${row.handle}`,
        detail: "no usable date",
        row: warningRow(row, input),
      });
      continue;
    }

    if (!input.securities.byHandle.has(row.security)) {
      // A currency pseudo-security, or a SEC row with no usable identity.
      skipped += 1;
      warnings.push({
        code: "missingInvestmentDetail",
        subject: `htrn=${row.handle}`,
        detail: `hsec=${row.security}`,
        row: warningRow(row, input),
      });
      continue;
    }

    if (!context.brokerageKeys.has(accountKey)) {
      skipped += 1;
      warnings.push({
        code: "investmentAccountMismatch",
        subject: `htrn=${row.handle}`,
        detail: accountKey,
        row: warningRow(row, input),
      });
      continue;
    }

    const codes = input.transactions.actionCodes;
    const action = mapInvestmentAction(row.action, codes);
    if (action === null) {
      skipped += 1;
      warnings.push({
        code: "unknownInvestmentAction",
        subject: `htrn=${row.handle}`,
        detail: `act=${row.action}`,
        row: warningRow(row, input),
      });
      continue;
    }

    if (isUnconfirmedInvestmentAction(row.action, codes)) {
      warnings.push({
        code: "unconfirmedInvestmentAction",
        subject: `htrn=${row.handle}`,
        detail: `act=${row.action}`,
        row: warningRow(row, input),
      });
    }

    // An employee option event lives only on an EMPLOYEE_OPTION
    // (`docs/specs/stock-options.md` 6.2). One on a security `mapSecurities`
    // did not type so (it moves shares, or Money typed it a stock) is
    // skipped and named, never written onto it.
    const security = input.securities.byHandle.get(row.security);
    if (
      ZERO_CASH_OPTION_EVENTS.has(action) &&
      security?.securityType !== "EMPLOYEE_OPTION"
    ) {
      skipped += 1;
      warnings.push({
        code: "optionSecurityTypeConflict",
        subject: security?.symbol ?? `hsec=${row.security}`,
        detail: action,
        row: warningRow(row, input),
      });
      continue;
    }

    rawByHandle.set(row.handle, row);
    const one = mapRow(row, accountKey, action, context);
    // Only a row mapOne refused maps to nothing; it named the reason.
    if (one.length === 0) skipped += 1;
    mapped.push(...one);
  }

  const warningRowFor = (handle: number) => {
    const row = rawByHandle.get(handle);
    return row === undefined ? undefined : warningRow(row, input);
  };
  // Share transfers first: an option moved between accounts hands the
  // exercise's replay the basis its source gave up, as the written rows do.
  // The two passes touch disjoint actions (ADD / REMOVE_SHARES against the
  // option closes and the stock trades).
  const paired = pairShareTransfers(mapped);
  const exercises = rebuildOptionExercisePairs({
    transactions: paired.transactions,
    securities: input.securities,
    cashLinkedHandles: context.cashLinkedHandles,
    warningRowFor,
  });
  warnings.push(...exercises.warnings);
  // After the exercises, which close option units as the expiry's position
  // is read.
  const expiries = closeExpiredPositions(exercises.transactions, warningRowFor);
  warnings.push(...expiries.warnings);
  const splits = mapSecuritySplits(input);
  warnings.push(...splits.warnings);
  const transactions = limitSalesToHeld(
    orderForReplay(expiries.transactions),
    context.salesByAmount,
    (handle) => {
      const row = rawByHandle.get(handle) as MnyTransaction;
      warnings.push({
        code: "missingInvestmentDetail",
        subject: `htrn=${handle}`,
        detail: `act=${row.action}`,
        row: warningRow(row, input),
      });
    },
  );

  return {
    transactions,
    referencedSecurities: new Set(
      transactions.map((transaction) => transaction.securityHandle),
    ),
    referencedPayees: new Set(
      transactions
        .map((transaction) => transaction.payeeHandle)
        .filter((handle): handle is number => handle !== null),
    ),
    referencedCategories: referencedTradeCategories(transactions),
    transfersPaired: paired.paired,
    skipped,
    rateGaps: context.rateGaps,
    securitySplits: splits.splits,
    warnings,
  };
}
