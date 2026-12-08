import { BondTerms } from "../domain/bond-terms";
import { parseYMD } from "../domain/calendar-date";
import { ExactDecimal } from "../domain/exact-decimal";
import { fractionalPower } from "../domain/exact-root";
import type { PricedPeriod } from "./accrual";
import { toMoney, unitsPerReference } from "./rounding";

/**
 * The `WHOLE_MONTHS_COMPOUND` accrual (`docs/specs/us-savings-bonds.md` 3.2):
 * the value of one reference amount of face is rounded at every period end and
 * on the first day of every month, and a unit's value is that figure divided by
 * the units of a reference amount, so `roundLot` scales it to the holding.
 * `periods` are always the lot's periods from the first, in order.
 */

function monthsOf(terms: BondTerms): number {
  const { schedule } = terms;
  if (schedule.anchor !== "LOT_PURCHASE_DATE") {
    throw new RangeError("WHOLE_MONTHS_COMPOUND needs a schedule in months");
  }
  return schedule.periodMonths;
}

/** What one whole period multiplies the value by: `1 + rate x periodMonths / 12`. */
function growthOf(terms: BondTerms, rate: ExactDecimal): ExactDecimal {
  return ExactDecimal.ONE.add(
    rate.mul(ExactDecimal.ratio(monthsOf(terms), 12)),
  );
}

function referenceAmountOf(terms: BondTerms): ExactDecimal {
  return unitsPerReference(terms).mul(
    ExactDecimal.parse(terms.instrument.faceValue),
  );
}

/** The value floor at the end of period `index`, when the terms name that end. */
function floored(
  terms: BondTerms,
  index: number,
  value: ExactDecimal,
): ExactDecimal {
  const floor = terms.valueFloor;
  if (floor === undefined || floor.months !== index * monthsOf(terms)) {
    return value;
  }
  return ExactDecimal.max(
    value,
    ExactDecimal.parse(floor.multiple).mul(referenceAmountOf(terms)),
  );
}

/**
 * Figures already computed for a terms document. A value is a pure function of
 * the terms, the rates of the periods so far and the whole months into the
 * current one, and it only changes on the first of a month, so a series of
 * days asks for the same few figures again and again; without this every day
 * re-ran the chain from the first period and the root of 3.2.
 *
 * The cache is a trie over the rate objects of the chain: a lot's rates are
 * resolved once and shared by every day, so following them by identity is one
 * map lookup per period. A rate that is equal but not the same object only
 * misses the cache and is computed again; it is never confused with another.
 * Bounded: a trie that outgrows `MEMO_LIMIT` nodes (many assumed scenarios over
 * one long-lived terms object) is dropped and rebuilt.
 */
interface ChainNode {
  /** The rounded value of a reference amount at the end of this chain's last period. */
  readonly value: ExactDecimal;
  readonly next: Map<ExactDecimal, ChainNode>;
  /** The value `months` whole months into a period at a rate, from this chain's end. */
  readonly within: Map<ExactDecimal, Map<number, ExactDecimal>>;
}

interface Memo {
  readonly root: ChainNode;
  nodes: number;
}

const MEMO_LIMIT = 20_000;
const memos = new WeakMap<BondTerms, Memo>();

function memoOf(terms: BondTerms): Memo {
  const known = memos.get(terms);
  if (known !== undefined && known.nodes < MEMO_LIMIT) return known;
  const memo: Memo = {
    root: {
      value: referenceAmountOf(terms),
      next: new Map(),
      within: new Map(),
    },
    nodes: 1,
  };
  memos.set(terms, memo);
  return memo;
}

/** The node at the end of `periods`, each period end rounded (and floored) once. */
function chainEnd(
  terms: BondTerms,
  periods: readonly PricedPeriod[],
): ChainNode {
  const memo = memoOf(terms);
  let node = memo.root;
  periods.forEach(({ rate }, i) => {
    let child = node.next.get(rate);
    if (child === undefined) {
      child = {
        value: floored(
          terms,
          i + 1,
          toMoney(terms, node.value.mul(growthOf(terms, rate))),
        ),
        next: new Map(),
        within: new Map(),
      };
      node.next.set(rate, child);
      memo.nodes += 1;
    }
    node = child;
  });
  return node;
}

/** The value of a reference amount at the end of the last of `periods`, each period end rounded. */
function referenceBase(
  terms: BondTerms,
  periods: readonly PricedPeriod[],
): ExactDecimal {
  return chainEnd(terms, periods).value;
}

/** The value of a reference amount `months` whole months into `current`, rounded. */
function referenceValue(
  terms: BondTerms,
  prior: readonly PricedPeriod[],
  current: PricedPeriod,
  months: number,
): ExactDecimal {
  const periodMonths = monthsOf(terms);
  if (months >= periodMonths) return referenceBase(terms, [...prior, current]);
  const node = chainEnd(terms, prior);
  let byMonths = node.within.get(current.rate);
  if (byMonths === undefined) {
    byMonths = new Map();
    node.within.set(current.rate, byMonths);
  }
  const known = byMonths.get(months);
  if (known !== undefined) return known;
  const inPeriod = toMoney(
    terms,
    node.value.mul(
      fractionalPower(growthOf(terms, current.rate), months, periodMonths),
    ),
  );
  byMonths.set(months, inPeriod);
  return inPeriod;
}

/** Whole calendar months from `start` to `asOf`, never negative. */
export function wholeMonthsBetween(start: string, asOf: string): number {
  const from = parseYMD(start);
  const to = parseYMD(asOf);
  const months =
    (to.year - from.year) * 12 +
    (to.month - from.month) -
    (to.day < from.day ? 1 : 0);
  return months < 0 ? 0 : months;
}

/** One unit's base after `periods`: the reference value over the units of a reference amount. */
export function monthlyUnitBase(
  terms: BondTerms,
  periods: readonly PricedPeriod[],
): ExactDecimal {
  return referenceBase(terms, periods).div(unitsPerReference(terms));
}

/** One unit's value on `asOf` inside `current`, before any penalty. */
export function monthlyUnitValue(
  terms: BondTerms,
  prior: readonly PricedPeriod[],
  current: PricedPeriod,
  asOf: string,
): ExactDecimal {
  return referenceValue(
    terms,
    prior,
    current,
    wholeMonthsBetween(current.period.start, asOf),
  ).div(unitsPerReference(terms));
}

/**
 * One unit's value `monthsBack` months before `asOf`, never earlier than the
 * start of the first period: what a redemption under
 * `FORFEIT_LAST_MONTHS_INTEREST` pays. The earlier month may fall in an earlier
 * period, whose own rate then applies.
 */
export function monthlyUnitValueBack(
  terms: BondTerms,
  prior: readonly PricedPeriod[],
  current: PricedPeriod,
  asOf: string,
  monthsBack: number,
): ExactDecimal {
  const periodMonths = monthsOf(terms);
  const elapsed =
    prior.length * periodMonths +
    wholeMonthsBetween(current.period.start, asOf);
  const target = elapsed > monthsBack ? elapsed - monthsBack : 0;
  const periods = [...prior, current];
  const complete = (target - (target % periodMonths)) / periodMonths;
  const at = complete < periods.length ? complete : periods.length - 1;
  return referenceValue(
    terms,
    periods.slice(0, at),
    periods[at],
    target - at * periodMonths,
  ).div(unitsPerReference(terms));
}

/** Whole months from the start of the first period to `asOf` inside `current`. */
export function monthsSinceStart(
  terms: BondTerms,
  prior: readonly PricedPeriod[],
  current: PricedPeriod,
  asOf: string,
): number {
  return (
    prior.length * monthsOf(terms) +
    wholeMonthsBetween(current.period.start, asOf)
  );
}
