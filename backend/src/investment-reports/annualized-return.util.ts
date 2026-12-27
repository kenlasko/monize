import {
  InvestmentAction,
  InvestmentTransaction,
} from "../securities/entities/investment-transaction.entity";
import {
  acquisitionCost,
  baseInvestmentAction,
  exerciseProceedsAdjustment,
  HELD_QUANTITY_THRESHOLD,
  investedFlowKind,
  investmentIncomeReceived,
  isExerciseOrAssignment,
  returnOfCapitalAmount,
} from "../securities/investment-replay.util";
import {
  FIAT_MONEY_DECIMALS,
  moneyUnits,
  roundToDecimals,
  sumMoney,
} from "../common/round.util";
import { daysBetween } from "../common/time-series/price-boundary.util";
import { xirrAnnualRate, XirrFlow } from "../common/time-series/xirr.util";
import { MWR_MIN_ANNUALISED_WINDOW_DAYS } from "../net-worth/invested-period-result.util";

/**
 * The "Total Annualized Return" column of an investment report: the
 * money-weighted return (XIRR) of one position over its whole history, in the
 * security's own currency
 * (`docs/specs/investment-report-period-returns.md` section 7).
 */

/** What one ledger row did to a position, from the investor's side. */
export interface PositionFlow {
  date: string;
  /**
   * Money the row moved: negative put in, positive came back, 0 for none.
   * `null` when the row cannot say, which leaves the rate unknown.
   */
  cash: number | null;
  /**
   * Shares that moved in (positive) or out (negative) with no money of their
   * own, valued at the close on or before the date.
   */
  shares: number;
  /** Whether the row is a share split. */
  split: boolean;
  /** The position's quantity once the row was applied. */
  quantityAfter: number;
}

/**
 * What an acquisition cost in the **security's** currency.
 *
 * Every monetary column the report produces is denominated in the holding's
 * own currency, so the row's `exchangeRate` -- which converts into the
 * settlement account's currency -- must not be applied here. The commission
 * still belongs in the basis: it is part of what was paid.
 */
export function securityCurrencyAcquisitionCost(
  tx: InvestmentTransaction,
): number | null {
  return acquisitionCost({
    quantity: tx.quantity,
    price: tx.price,
    commission: tx.commission,
    totalAmount: tx.totalAmount,
    // An exercise's stock leg carries the option's basis (stock-options 6.3).
    action: tx.action,
    linkedTransactionId: tx.linkedTransactionId,
    exerciseLeg: tx.exerciseLeg,
    basisAdjustment: tx.basisAdjustment,
  });
}

/** What a sale fetched, net of its charges, or `null` when the row cannot say. */
export function saleProceeds(tx: InvestmentTransaction): number | null {
  const total = Number(tx.totalAmount);
  return Number.isFinite(total) && total > 0 ? total : null;
}

/**
 * The flow of one row. `basisRelieved` is what the row took off a known cost
 * basis, `null` when the basis is unknown; only an exercise reads it, because
 * the option's cost moves into the shares it bought rather than being lost.
 * `everHeld` is whether the row's own account held shares on any earlier day.
 */
export function positionFlowOf(
  tx: InvestmentTransaction,
  quantityAfter: number,
  basisRelieved: number | null,
  everHeld: boolean,
): PositionFlow {
  const flow = (cash: number | null, shares = 0): PositionFlow => ({
    date: tx.transactionDate,
    cash,
    shares,
    split: baseInvestmentAction(tx.action) === InvestmentAction.SPLIT,
    quantityAfter,
  });
  const quantity = Number(tx.quantity) || 0;

  switch (baseInvestmentAction(tx.action)) {
    case InvestmentAction.BUY: {
      const cost = securityCurrencyAcquisitionCost(tx);
      return flow(cost === null ? null : -cost);
    }
    case InvestmentAction.SELL: {
      // A fee above the price makes a sale cost money: stated, so known.
      const total = Number(tx.totalAmount);
      const proceeds = total < 0 ? total : saleProceeds(tx);
      const adjustment = exerciseProceedsAdjustment(tx);
      return flow(
        proceeds === null || adjustment === null ? null : proceeds + adjustment,
      );
    }
    case InvestmentAction.REINVEST: {
      // A reinvestment spends what the position earned on the same day, so it
      // is no money in and none out. Shares nothing earlier could have earned
      // (a ledger that opens on one) were paid for from outside.
      if (everHeld) return flow(0);
      const cost = securityCurrencyAcquisitionCost(tx);
      return flow(cost === null ? null : -cost);
    }
    case InvestmentAction.RETURN_OF_CAPITAL:
      return flow(returnOfCapitalAmount({ totalAmount: tx.totalAmount }));
    case InvestmentAction.MISC_EXPENSE:
      return flow(-(Number(tx.totalAmount) || 0));
  }
  if (isExerciseOrAssignment(tx.action)) return flow(basisRelieved);

  switch (investedFlowKind(tx.action)) {
    case "capitalIn":
      return flow(0, quantity);
    case "capitalOut":
      return flow(0, -quantity);
    case "income":
      return flow(investmentIncomeReceived(tx));
    default:
      // A split moves no value.
      return flow(0);
  }
}

/**
 * The annual money-weighted rate as a percentage, or `null` when it is
 * unknown. The whole missing-data policy is section 7.3 of the spec.
 */
export function annualizedReturnPercent(input: {
  /** In replay order, so ascending by date. */
  flows: readonly PositionFlow[];
  /** The quantity `marketValue` values. */
  quantity: number;
  marketValue: number | null;
  asOfDate: string;
  closeOnOrBefore: (date: string) => { date: string; close: number } | null;
}): number | null {
  const { flows, quantity, marketValue, asOfDate, closeOnOrBefore } = input;
  if (marketValue === null || flows.length === 0) return null;

  // Shares the flows do not account for have no date they were paid for.
  const replayed = flows[flows.length - 1].quantityAfter;
  if (Math.abs(replayed - quantity) >= HELD_QUANTITY_THRESHOLD) return null;

  // Netted per day, as the solver reads them.
  const byDay = new Map<string, number[]>();
  for (const [i, flow] of flows.entries()) {
    // A position short at a day's end holds somebody else's money: its sale
    // comes before its cost, and the rate that solves it reads a gain as a
    // loss. Judged at the day's end, so a same-day sale entered before its
    // purchase is not one, and past the residue the report calls not held.
    const endsDay = flows[i + 1]?.date !== flow.date;
    if (endsDay && flow.quantityAfter <= -HELD_QUANTITY_THRESHOLD) return null;

    if (flow.cash === null) return null;
    let amount = flow.cash;
    if (flow.shares !== 0) {
      const price = closeOnOrBefore(flow.date);
      // A stored zero is no price for shares that moved.
      if (price === null || price.close <= 0) return null;
      // Shares are counted as they stood when they moved. A split before that
      // but after the close leaves the close in the old units, and one after
      // the movement may have restated it: either way the two do not multiply,
      // as for a period's price change (`splitInWindow`).
      const splitApart = flows.some(
        (other, j) => other.split && (j > i || other.date > price.date),
      );
      if (splitApart) return null;
      amount -= flow.shares * price.close;
    }
    if (amount !== 0) {
      byDay.set(flow.date, [...(byDay.get(flow.date) ?? []), amount]);
    }
  }
  const dated = [...byDay.entries()]
    .map(([date, amounts]) => ({ date, amount: sumMoney(amounts) }))
    .filter(({ amount }) => amount !== 0);
  if (dated.length === 0) return null;

  const start = dated[0].date;
  const windowDays = daysBetween(start, asOfDate);
  if (windowDays < MWR_MIN_ANNUALISED_WINDOW_DAYS) return null;

  // Money went in and none of it is left or came back: the whole of it was
  // lost, the limit the solver's open bracket cannot reach.
  if (marketValue === 0 && dated.every(({ amount }) => amount < 0)) return -100;

  const schedule: XirrFlow[] = [
    ...dated.map(({ date, amount }) => ({
      dayOffset: daysBetween(start, date),
      amountMinor: moneyUnits(amount, FIAT_MONEY_DECIMALS),
    })),
    {
      dayOffset: windowDays,
      amountMinor: moneyUnits(marketValue, FIAT_MONEY_DECIMALS),
    },
  ];
  const rate = xirrAnnualRate(schedule);
  return rate === null ? null : roundToDecimals(rate * 100, 4);
}
