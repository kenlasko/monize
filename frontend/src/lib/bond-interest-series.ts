import { roundToDecimals } from '@/lib/format';
import type { BondRateScheduleEntry } from '@/types/bond';

/** One period end of a lot: the interest earned so far, for the whole holding. */
export interface BondInterestPoint {
  index: number;
  /** The period end, YYYY-MM-DD. */
  end: string;
  /** The period's rate is a projection, not a known or announced one. */
  projected: boolean;
  /** Cumulative interest by what earned it, in currency units. */
  fixed: number;
  margin: number;
  inflation: number;
  announced: number;
}

export interface BondInterestSeries {
  /** The periods whose interest is known, up to the first that is not. */
  points: BondInterestPoint[];
  /** The first period whose interest is unknown; the series stops before it. */
  unknownFromPeriod: number | null;
  /** Some period's interest was announced, so the chart has that series. */
  hasAnnounced: boolean;
}

/** The places the server states a per-bond part to (`attributeInterest`). */
const PART_PLACES = 10;
/** The places a running figure is kept to when no rounding is asked for. */
const FIGURE_PLACES = 4;

/** A per-bond part as a whole number of its last place, so a running total is exact. */
function partUnits(part: string): bigint {
  return BigInt(Math.round(Number(part) * 10 ** PART_PLACES));
}

/**
 * A per-bond total for the whole holding, rounded once, half away from zero. A
 * lot's quantity is whole: the server refuses to derive lots from a fraction.
 */
function holdingFigure(units: bigint, quantity: number, places: number): number {
  const step = BigInt(10 ** (PART_PLACES - places));
  const whole = units * BigInt(quantity);
  const half = whole < BigInt(0) ? -step / BigInt(2) : step / BigInt(2);
  return Number((whole + half) / step) / 10 ** places;
}

/**
 * The cumulative interest of a lot at each period end (spec 13.4), summed from
 * the per-period parts the server attributed (13.2) and never recomputed from a
 * rate. A period with an unknown part ends the series: a later total would be a
 * subtotal under a total's name, and `null` is not zero.
 *
 * `restDecimals` is given for a composite rule only, whose benchmark part is the
 * rest of the interest: the figures are rounded to those decimals and the
 * inflation part is the rounded total less the others (never below zero), the server's rule for
 * the scenario table (`scenarioOf`), so the last bar and the table agree.
 */
export function buildBondInterestSeries(
  schedule: readonly BondRateScheduleEntry[],
  quantity: number,
  restDecimals?: number,
): BondInterestSeries {
  const places = restDecimals ?? FIGURE_PLACES;
  const points: BondInterestPoint[] = [];
  let fixed = BigInt(0);
  let margin = BigInt(0);
  let inflation = BigInt(0);
  let announced = BigInt(0);
  let total = BigInt(0);
  let hasAnnounced = false;
  for (const entry of schedule) {
    if (
      entry.interest === null ||
      entry.fixedPart === null ||
      entry.addendPart === null ||
      entry.benchmarkPart === null ||
      entry.announcedPart === null
    ) {
      return { points, unknownFromPeriod: entry.index, hasAnnounced };
    }
    fixed += partUnits(entry.fixedPart);
    margin += partUnits(entry.addendPart);
    inflation += partUnits(entry.benchmarkPart);
    announced += partUnits(entry.announcedPart);
    total += partUnits(entry.interest);
    if (Number(entry.announcedPart) !== 0) hasAnnounced = true;
    const figure = (units: bigint) => holdingFigure(units, quantity, places);
    const others = figure(fixed) + figure(margin) + figure(announced);
    points.push({
      index: entry.index,
      end: entry.end,
      projected: entry.rateSource === 'PROJECTED',
      fixed: figure(fixed),
      margin: figure(margin),
      inflation:
        restDecimals === undefined
          ? figure(inflation)
          : Math.max(0, roundToDecimals(figure(total) - others, places)),
      announced: figure(announced),
    });
  }
  return { points, unknownFromPeriod: null, hasAnnounced };
}
