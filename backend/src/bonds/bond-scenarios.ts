import { BondLotsRefusal } from "./bond-lots";
import { ExactDecimal } from "./domain/exact-decimal";
import { BondValuation, RateScheduleEntry } from "./engine/bond-engine";

/** One assumed benchmark value and the figures it gives over the open lots (spec 13.3). */
export interface BondScenario {
  /** The assumed value as given, a fraction. */
  readonly value: string;
  readonly maturityValue: string | null;
  readonly totalInterest: string | null;
  readonly fixedInterest: string | null;
  readonly benchmarkInterest: string | null;
  readonly addendInterest: string | null;
  readonly announcedInterest: string | null;
}

export interface BondScenarios {
  readonly securityId: string;
  readonly benchmarkId: string;
  readonly asOf: string;
  /** Set when the lots cannot be derived; every figure is then null. */
  readonly refusal: BondLotsRefusal | null;
  readonly scenarios: readonly BondScenario[];
}

type PartOf = (entry: RateScheduleEntry) => string | null;

/** Per bond over every period of the lot; null when any period's part is unknown. */
function perBondSum(
  valuation: BondValuation,
  part: PartOf,
): ExactDecimal | null {
  let total = ExactDecimal.ZERO;
  for (const entry of valuation.rateSchedule) {
    const figure = part(entry);
    if (figure === null) return null;
    total = total.add(ExactDecimal.parse(figure));
  }
  return total;
}

/**
 * The sum over the lots of a per-lot figure, each lot rounded to `places` only
 * at the end of its own sum; null when any lot has no figure. No lots is zero.
 */
function overLots<T>(
  lots: readonly T[],
  places: number,
  figure: (lot: T) => ExactDecimal | null,
): string | null {
  let total = ExactDecimal.ZERO;
  for (const lot of lots) {
    const perLot = figure(lot);
    if (perLot === null) return null;
    total = total.add(perLot.roundHalfUp(places));
  }
  return total.toFixed(places);
}

/** One lot's interest by what earned it, each rounded; null when a period is unknown. */
interface LotParts {
  readonly fixed: ExactDecimal | null;
  readonly benchmark: ExactDecimal | null;
  readonly addend: ExactDecimal | null;
  readonly announced: ExactDecimal | null;
}

const least = (a: ExactDecimal, b: ExactDecimal) => (a.cmp(b) < 0 ? a : b);

/**
 * The parts of a composite rule's lot, which add up to its interest rounded
 * once: the fixed part, then the announced part up to what is left (both may
 * round up), then the benchmark's as the rest, as it is of every period's. No
 * part is negative. The chart does the same (`buildBondInterestSeries`).
 */
function compositeParts(
  whole: ExactDecimal,
  fixed: ExactDecimal,
  announced: ExactDecimal,
): Pick<LotParts, "benchmark" | "announced"> {
  const left = whole.sub(fixed);
  const capped = least(announced, left);
  return { announced: capped, benchmark: left.sub(capped) };
}

function lotParts(lot: BondValuation, places: number): LotParts {
  const rounded = (part: PartOf) => {
    const perBond = perBondSum(lot, part);
    return perBond === null
      ? null
      : perBond.mul(ExactDecimal.fromInt(lot.quantity)).roundHalfUp(places);
  };
  const parts: LotParts = {
    fixed: rounded((e) => e.fixedPart),
    benchmark: rounded((e) => e.benchmarkPart),
    addend: rounded((e) => e.addendPart),
    announced: rounded((e) => e.announcedPart),
  };
  if (lot.rateRule.type !== "FIXED_PLUS_INFLATION_COMPOSITE") return parts;
  const whole = rounded((e) => e.interest);
  return whole === null || parts.fixed === null || parts.announced === null
    ? parts
    : { ...parts, ...compositeParts(whole, parts.fixed, parts.announced) };
}

/**
 * The figures of one scenario from the lots valued under it (spec 13.3).
 *
 * Each part of the interest is the per-bond sum over the periods (a coupon bond's
 * periods are the coupons as paid, rounded per bond; a compounding bond's are the
 * exact accrual, and a savings bond's what its rounded value rises by) times the
 * quantity, rounded once per lot. `totalInterest` is the sum of the four rounded
 * parts, so the parts always add up to it. A composite rule's parts share the
 * lot's rounded interest (`compositeParts`), so its total is the maturity value
 * less the price to the cent.
 */
export function scenarioOf(
  value: string,
  lots: readonly BondValuation[],
  places: number,
): BondScenario {
  const partsOfLots = lots.map((lot) => lotParts(lot, places));
  const interest = (name: keyof LotParts) =>
    overLots(partsOfLots, places, (lot) => lot[name]);
  const fixedInterest = interest("fixed");
  const benchmarkInterest = interest("benchmark");
  const addendInterest = interest("addend");
  const announcedInterest = interest("announced");
  const parts = [
    fixedInterest,
    benchmarkInterest,
    addendInterest,
    announcedInterest,
  ];
  const totalInterest = parts.some((part) => part === null)
    ? null
    : parts
        .reduce(
          (sum, part) => sum.add(ExactDecimal.parse(part as string)),
          ExactDecimal.ZERO,
        )
        .toFixed(places);
  return {
    value,
    maturityValue: overLots(lots, places, (lot) => {
      const maturity = lot.maturityValueKnown ?? lot.maturityValueProjected;
      return maturity === null ? null : ExactDecimal.parse(maturity);
    }),
    totalInterest,
    fixedInterest,
    benchmarkInterest,
    addendInterest,
    announcedInterest,
  };
}

/** Every figure null: the lots cannot be derived. */
export function unknownScenario(value: string): BondScenario {
  return {
    value,
    maturityValue: null,
    totalInterest: null,
    fixedInterest: null,
    benchmarkInterest: null,
    addendInterest: null,
    announcedInterest: null,
  };
}
