import { addMonthsClamped } from "../../common/recurrence";
import { formatDateYMDLocal } from "../../common/date-utils";
import {
  moneyDecimalsFor,
  roundMoney,
  sumMoney,
} from "../../common/round.util";
import {
  buildVestingSchedule,
  type VestingTranche,
} from "../../securities/employee-option-schedule.util";
import { demoSecurities, generatePriceHistory } from "./securities";

/**
 * The demo's stock options (`docs/specs/stock-options.md`): one traded call,
 * bought to open and still held, and one employee option grant, partly
 * vested, with one exercise and hold. Both are in the US Stock Portfolio, on
 * its two stocks, and every date is relative to the day the demo is seeded,
 * so the call is never expired and the grant always has a vest to come.
 *
 * Kept small enough for the pair's cash: the call costs one contract's
 * premium and the exercise four shares at the strike.
 */

/** A price row as `generatePriceHistory` draws it. */
export interface DemoPrice {
  date: string;
  close: number;
}

/** The traded call's terms; its dates come from the seeding day. */
export const demoTradedCall = {
  underlyingSymbol: "AAPL",
  accountKey: "us_stocks",
  right: "CALL" as const,
  strike: 270,
  /** One contract, in units of the underlying as the ledger stores them. */
  units: 100,
  contractSize: 100,
  /** Bought this many months before the seeding day. */
  boughtMonthsAgo: 2,
  /** Expires on the third Friday of the month this many months ahead. */
  expiresInMonths: 4,
  commission: 0.65,
  /** The premium drawn from the day it was bought to the seeding day. */
  premiumAtPurchase: 6.8,
  premiumNow: 8.15,
  dailyVolatility: 0.035,
};

/** The employee grant's terms; its dates come from the seeding day. */
export const demoEmployeeGrant = {
  underlyingSymbol: "MSFT",
  accountKey: "us_stocks",
  name: "Microsoft option grant",
  taxKind: "NSO" as const,
  quantity: 120,
  strike: 350,
  /** Granted this many months before the seeding day, inside the ledger. */
  grantedMonthsAgo: 11,
  grantDay: 15,
  expiresAfterMonths: 120,
  /** 25% six months after the grant, then 25% every six months. */
  vesting: {
    firstVestMonths: 6,
    firstVestPercent: 25,
    nextVestPercent: 25,
    nextVestPeriodMonths: 6,
  },
  /** Exercised and held on the first trading day on or after this many months ago. */
  exercisedMonthsAgo: 3,
  exerciseDay: 12,
  exerciseUnits: 4,
  commission: 9.99,
};

export interface DemoTradedCallPlan {
  symbol: string;
  name: string;
  underlyingSymbol: string;
  accountKey: string;
  currency: string;
  right: "CALL";
  strike: number;
  expirationDate: string;
  contractSize: number;
  /** Units of the underlying: one contract of `contractSize` shares. */
  quantity: number;
  buyDate: string;
  premium: number;
  commission: number;
  totalAmount: number;
  description: string;
  prices: DemoPrice[];
}

export interface DemoEmployeeExercisePlan {
  date: string;
  units: number;
  /** The underlying's close on the day: the NSO basis. */
  marketPrice: number;
  commission: number;
  /** The BUY's cash: units at the strike plus the commission. */
  totalAmount: number;
  /** The NSO spread, (market - strike) x units, carried into the basis. */
  basisAdjustment: number;
  description: string;
}

export interface DemoEmployeeGrantPlan {
  symbol: string;
  name: string;
  underlyingSymbol: string;
  accountKey: string;
  currency: string;
  taxKind: "NSO";
  strike: number;
  quantity: number;
  grantDate: string;
  expirationDate: string;
  vests: VestingTranche[];
  exercise: DemoEmployeeExercisePlan;
}

export interface DemoOptionsPlan {
  call: DemoTradedCallPlan | null;
  grant: DemoEmployeeGrantPlan | null;
}

/** Decimals of the demo's USD money columns. */
const MONEY_DECIMALS = moneyDecimalsFor(null);
/** `basis_adjustment` is stored to the column's eight places. */
const ADJUSTMENT_DECIMALS = 8;

/** The third Friday of the month `monthsAhead` after `reference`, as `YYYY-MM-DD`. */
export function thirdFriday(reference: Date, monthsAhead: number): string {
  const first = new Date(
    reference.getFullYear(),
    reference.getMonth() + monthsAhead,
    1,
  );
  const toFriday = (5 - first.getDay() + 7) % 7;
  return formatDateYMDLocal(
    new Date(first.getFullYear(), first.getMonth(), 1 + toFriday + 14),
  );
}

/**
 * A listed option's OCC symbol: the root, the expiry as YYMMDD, C or P, and
 * the strike in thousandths over eight digits (`AAPL270416C00270000`).
 */
export function occSymbol(
  root: string,
  expirationDate: string,
  right: "CALL" | "PUT",
  strike: number,
): string {
  const [year, month, day] = expirationDate.split("-");
  const strikeDigits = String(Math.round(strike * 1000)).padStart(8, "0");
  return `${root}${year.slice(2)}${month}${day}${right === "CALL" ? "C" : "P"}${strikeDigits}`;
}

/** The first price on or after `ymd`, or null when the history ends before it. */
function firstPriceOnOrAfter(
  prices: readonly DemoPrice[],
  ymd: string,
): DemoPrice | null {
  return prices.find((p) => p.date >= ymd) ?? null;
}

function tradedCallPlan(
  reference: Date,
  histories: ReadonlyMap<string, readonly DemoPrice[]>,
): DemoTradedCallPlan | null {
  const c = demoTradedCall;
  const underlying = demoSecurities.find(
    (s) => s.symbol === c.underlyingSymbol,
  );
  if (!underlying || !histories.has(c.underlyingSymbol)) return null;
  const expirationDate = thirdFriday(reference, c.expiresInMonths);
  const symbol = occSymbol(
    c.underlyingSymbol,
    expirationDate,
    c.right,
    c.strike,
  );
  // The option's own quotes, from the day it was bought: the first is the
  // premium paid, the last today's value.
  const prices = generatePriceHistory(
    {
      ...underlying,
      symbol,
      basePrice: c.premiumAtPurchase,
      currentPrice: c.premiumNow,
      dailyVolatility: c.dailyVolatility,
    },
    reference,
    c.boughtMonthsAgo,
  );
  if (prices.length === 0) return null;
  const quantity = c.units;
  const premium = prices[0].close;
  return {
    symbol,
    name: `${c.underlyingSymbol} ${expirationDate} ${c.strike} Call`,
    underlyingSymbol: c.underlyingSymbol,
    accountKey: c.accountKey,
    currency: underlying.currency,
    right: c.right,
    strike: c.strike,
    expirationDate,
    contractSize: c.contractSize,
    quantity,
    buyDate: prices[0].date,
    premium,
    commission: c.commission,
    totalAmount: sumMoney(
      [roundMoney(quantity * premium, MONEY_DECIMALS), c.commission],
      MONEY_DECIMALS,
    ),
    description: `Buy to open ${symbol}`,
    prices,
  };
}

function employeeGrantPlan(
  reference: Date,
  histories: ReadonlyMap<string, readonly DemoPrice[]>,
): DemoEmployeeGrantPlan | null {
  const g = demoEmployeeGrant;
  const underlying = demoSecurities.find(
    (s) => s.symbol === g.underlyingSymbol,
  );
  const history = histories.get(g.underlyingSymbol);
  if (!underlying || !history) return null;
  const grantDate = formatDateYMDLocal(
    new Date(
      reference.getFullYear(),
      reference.getMonth() - g.grantedMonthsAgo,
      g.grantDay,
    ),
  );
  const expirationDate = addMonthsClamped(grantDate, g.expiresAfterMonths);
  const vests = buildVestingSchedule({
    grantDate,
    quantity: g.quantity,
    expirationDate,
    ...g.vesting,
  });
  const day = firstPriceOnOrAfter(
    history,
    formatDateYMDLocal(
      new Date(
        reference.getFullYear(),
        reference.getMonth() - g.exercisedMonthsAgo,
        g.exerciseDay,
      ),
    ),
  );
  if (!day) return null;
  const units = g.exerciseUnits;
  return {
    symbol: `${g.underlyingSymbol} ESO`,
    name: g.name,
    underlyingSymbol: g.underlyingSymbol,
    accountKey: g.accountKey,
    currency: underlying.currency,
    taxKind: g.taxKind,
    strike: g.strike,
    quantity: g.quantity,
    grantDate,
    expirationDate,
    vests,
    exercise: {
      date: day.date,
      units,
      marketPrice: day.close,
      commission: g.commission,
      totalAmount: sumMoney(
        [roundMoney(units * g.strike, MONEY_DECIMALS), g.commission],
        MONEY_DECIMALS,
      ),
      basisAdjustment: roundMoney(
        (day.close - g.strike) * units,
        ADJUSTMENT_DECIMALS,
      ),
      description: `Exercise ${units} ${g.underlyingSymbol} ESO and hold`,
    },
  };
}

/**
 * The demo's options for a seed run on `reference`, read from the price
 * histories that run stores for the demo stocks (so the premium paid and the
 * exercise's market price are prices the demo holds). A part whose underlying
 * has no history is null and is not seeded.
 */
export function buildDemoOptionsPlan(
  reference: Date,
  histories: ReadonlyMap<string, readonly DemoPrice[]>,
): DemoOptionsPlan {
  return {
    call: tradedCallPlan(reference, histories),
    grant: employeeGrantPlan(reference, histories),
  };
}

/**
 * The shares the plan adds to a demo stock's position in an account, and
 * their cost basis (the exercise's cash plus its NSO spread), so the holding
 * the seed stores counts the exercised shares. Null for any other position.
 */
export function demoOptionSharesAcquired(
  plan: DemoOptionsPlan,
  symbol: string,
  accountKey: string,
): { quantity: number; cost: number } | null {
  const grant = plan.grant;
  if (
    !grant ||
    grant.underlyingSymbol !== symbol ||
    grant.accountKey !== accountKey
  ) {
    return null;
  }
  return {
    quantity: grant.exercise.units,
    cost: sumMoney(
      [grant.exercise.totalAmount, grant.exercise.basisAdjustment],
      MONEY_DECIMALS,
    ),
  };
}
