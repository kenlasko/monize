import { roundMoney, roundToDecimals } from "../common/round.util";
import { InvestmentAction } from "./entities/investment-transaction.entity";

/**
 * The employee option fold (`docs/specs/stock-options.md` sections 4, 6.4, 9
 * table E and 11): the counts of one grant (one `EMPLOYEE_OPTION` security in
 * one account) as of a day, and what its vested and unvested options are
 * worth on paper. Pure; `EmployeeOptionsService.getSummary` reads the rows and
 * the price and calls it. Nothing here joins a total (SO-4).
 *
 * - Rows dated after `asOf` are not counted, so a future-dated vest reads as
 *   unvested until its day. VOID rows are not rows.
 * - After `expirationDate` every outstanding option reads as expired, whether
 *   or not an `OPTION_EXPIRE` row exists: expired is then granted minus
 *   exercised. Money's rounding leaves a grant of 50 vesting 48; the 2 are
 *   unvested until expiry and expired after it.
 * - Outstanding is granted - exercised - expired; vested outstanding is
 *   vested - exercised - expired, never below zero nor above outstanding;
 *   unvested is the rest.
 * - Intrinsic value is units x max(0, price - strike), at money precision. A
 *   missing underlying, strike or price makes it unknown (`null`) wherever
 *   there are units to value; no units are worth 0 whatever is missing.
 * - A grant in another currency than its company stock has no price and no
 *   value (`CURRENCY_MISMATCH`): the stock's close is in the stock's currency
 *   and the strike in the grant's, so their difference is in neither.
 */

export interface EmployeeOptionRow {
  readonly action: InvestmentAction | string;
  readonly transactionDate: string;
  readonly quantity: number | string | null;
  readonly status?: string | null;
}

export interface EmployeeOptionTerms {
  readonly strikePrice: number | null;
  readonly expirationDate: string | null;
  readonly hasUnderlying: boolean;
  /**
   * True when the grant's currency is not its company stock's. Absent: they
   * match, as on the exercise path, which refuses a mismatch before it folds.
   */
  readonly currencyMismatch?: boolean;
}

export interface UnderlyingClose {
  readonly price: number;
  readonly date: string;
}

/** Why the values are unknown, in the order they are named (spec 6.4). */
export type EmployeeOptionMissingReason =
  "NO_UNDERLYING" | "CURRENCY_MISMATCH" | "NO_STRIKE" | "NO_PRICE";

export interface EmployeeOptionFold {
  granted: number;
  vested: number;
  exercised: number;
  expired: number;
  outstanding: number;
  vestedOutstanding: number;
  unvested: number;
  nextVest: { date: string; quantity: number } | null;
  underlyingPrice: number | null;
  underlyingPriceDate: string | null;
  vestedIntrinsicValue: number | null;
  unvestedIntrinsicValue: number | null;
  valuationComplete: boolean;
  missingReason: EmployeeOptionMissingReason | null;
}

/** Below this many options a count is a float residue, not an option. */
const COUNT_EPSILON = 1e-8;

/** Counts are whole options in practice; keep them free of float residue. */
function cleanCount(value: number): number {
  const rounded = roundToDecimals(value, 8);
  return Math.abs(rounded) < COUNT_EPSILON ? 0 : rounded;
}

function quantityOf(row: EmployeeOptionRow): number {
  const q = Number(row.quantity);
  return Number.isFinite(q) ? Math.abs(q) : 0;
}

/** Whether `asOf` is past the grant's last exercisable day. */
export function isGrantPastExpiry(
  expirationDate: string | null,
  asOf: string,
): boolean {
  return expirationDate !== null && asOf > expirationDate;
}

function missingReasonOf(
  terms: EmployeeOptionTerms,
  close: UnderlyingClose | null,
): EmployeeOptionMissingReason | null {
  if (!terms.hasUnderlying) return "NO_UNDERLYING";
  if (terms.currencyMismatch === true) return "CURRENCY_MISMATCH";
  if (
    terms.strikePrice === null ||
    !Number.isFinite(terms.strikePrice) ||
    terms.strikePrice <= 0
  ) {
    return "NO_STRIKE";
  }
  if (close === null || !Number.isFinite(close.price) || close.price <= 0) {
    return "NO_PRICE";
  }
  return null;
}

function intrinsic(
  units: number,
  spread: number | null,
  missing: boolean,
): number | null {
  if (units <= COUNT_EPSILON) return 0;
  if (missing || spread === null) return null;
  return roundMoney(units * spread);
}

export function foldEmployeeOption(
  rows: readonly EmployeeOptionRow[],
  terms: EmployeeOptionTerms,
  asOf: string,
  close: UnderlyingClose | null,
): EmployeeOptionFold {
  let granted = 0;
  let vested = 0;
  let exercised = 0;
  let expiredRows = 0;
  const futureVests = new Map<string, number>();
  for (const row of rows) {
    if (row.status === "VOID") continue;
    const units = quantityOf(row);
    if (row.transactionDate > asOf) {
      if (row.action === InvestmentAction.OPTION_VEST) {
        futureVests.set(
          row.transactionDate,
          (futureVests.get(row.transactionDate) ?? 0) + units,
        );
      }
      continue;
    }
    switch (row.action) {
      case InvestmentAction.OPTION_GRANT:
        granted += units;
        break;
      case InvestmentAction.OPTION_VEST:
        vested += units;
        break;
      case InvestmentAction.OPTION_EXERCISE:
        exercised += units;
        break;
      case InvestmentAction.OPTION_EXPIRE:
        expiredRows += units;
        break;
      default:
        break;
    }
  }

  const pastExpiry = isGrantPastExpiry(terms.expirationDate, asOf);
  const expired = cleanCount(
    pastExpiry
      ? Math.max(expiredRows, granted - exercised, 0)
      : Math.min(expiredRows, Math.max(granted - exercised, 0)),
  );
  const outstanding = cleanCount(Math.max(granted - exercised - expired, 0));
  const vestedOutstanding = cleanCount(
    Math.min(Math.max(vested - exercised - expired, 0), outstanding),
  );
  const unvested = cleanCount(outstanding - vestedOutstanding);

  const nextVestDate = pastExpiry
    ? undefined
    : [...futureVests.keys()]
        .filter(
          (date) =>
            terms.expirationDate === null || date <= terms.expirationDate,
        )
        .sort()[0];
  const nextVest =
    nextVestDate !== undefined
      ? {
          date: nextVestDate,
          quantity: cleanCount(futureVests.get(nextVestDate) ?? 0),
        }
      : null;

  const missingReason = missingReasonOf(terms, close);
  const missing = missingReason !== null;
  const priced = terms.hasUnderlying && terms.currencyMismatch !== true;
  const spread =
    !missing && close && terms.strikePrice !== null
      ? Math.max(0, close.price - terms.strikePrice)
      : null;

  return {
    granted: cleanCount(granted),
    vested: cleanCount(vested),
    exercised: cleanCount(exercised),
    expired,
    outstanding,
    vestedOutstanding,
    unvested,
    nextVest,
    // A close in another currency than the grant's is no price for it.
    underlyingPrice: priced && close ? close.price : null,
    underlyingPriceDate: priced && close ? close.date : null,
    vestedIntrinsicValue: intrinsic(vestedOutstanding, spread, missing),
    unvestedIntrinsicValue: intrinsic(unvested, spread, missing),
    valuationComplete: !missing,
    missingReason,
  };
}

/** The first day a grant's history exercises more options than had vested. */
export interface OverExercise {
  readonly date: string;
  readonly vested: number;
  readonly exercised: number;
}

/**
 * The first day, up to the expiry, on which the options exercised so far
 * exceed the options vested so far, or `null` when no day does
 * (`docs/specs/stock-options.md` section 8). The fold checks a new exercise
 * on its own date only; this checks every exercise date, so a back-dated
 * exercise cannot spend options a later one already spent, and an edit or
 * delete of a vest cannot leave an exercise standing on options that never
 * vested. Expiry rows are left out: whether one forfeited vested or unvested
 * options is not recorded, and the fold's own check on the date covers a
 * new exercise of expired options. VOID rows are not rows.
 */
export function firstOverExercise(
  rows: readonly EmployeeOptionRow[],
  expirationDate: string | null,
): OverExercise | null {
  const live = rows
    .filter(
      (row) =>
        row.status !== "VOID" &&
        (expirationDate === null || row.transactionDate <= expirationDate),
    )
    .slice()
    .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
  let vested = 0;
  let exercised = 0;
  for (let i = 0; i < live.length;) {
    const date = live[i].transactionDate;
    let exercisesToday = false;
    for (; i < live.length && live[i].transactionDate === date; i++) {
      const row = live[i];
      if (row.action === InvestmentAction.OPTION_VEST) {
        vested += quantityOf(row);
      } else if (row.action === InvestmentAction.OPTION_EXERCISE) {
        exercised += quantityOf(row);
        exercisesToday = true;
      }
    }
    if (exercisesToday && exercised - vested > COUNT_EPSILON) {
      return {
        date,
        vested: cleanCount(vested),
        exercised: cleanCount(exercised),
      };
    }
  }
  return null;
}
