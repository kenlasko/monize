import { FrequencyType } from "../../../scheduled-transactions/dto/create-scheduled-transaction.dto";
import { FREQUENCY_CYCLE_DAYS } from "../../../common/recurrence";

/**
 * A bill series' cadence read from its own instance dates.
 *
 * `BILL` is an accumulation of instances -- one row per occurrence -- so a
 * series carries its own answer to "how often": the spacing between
 * consecutive `dt` values. That is evidence from the file in front of us,
 * where `BILL.frq` is a code this repository has never been able to observe
 * (`MNY_FREQUENCY` explains what is known and how). Issue #1150 is what the
 * difference costs: a table entry taken on trust turned yearly bills into
 * bimonthly ones, and every one of those files said "365 days apart" in data
 * nothing was reading.
 *
 * So the mapper asks the dates first and the code second. Where the two agree
 * this changes nothing; where they disagree the dates win, because a code
 * table is a claim about Money and the dates are the user's bill.
 */

/**
 * Mean days in one cycle of each frequency.
 *
 * An alias for `FREQUENCY_CYCLE_DAYS`, not a copy: `map-bills.ts` derives its
 * activity horizon from it, `mny-model.ts` matches Money's recurrence codes
 * against it, and this module matches observed instance spacing against it --
 * three readers, one list of cycle lengths.
 */
export const CADENCE_DAYS: Record<FrequencyType, number> = FREQUENCY_CYCLE_DAYS;

/**
 * How far an observed gap may sit from a cadence and still be read as it.
 *
 * Matching is by ratio rather than by difference so the short periods are not
 * swallowed by the long ones: 12% of a week is a day, 12% of a year is six
 * weeks. The pairs this has to keep apart are the close ones -- 28 days versus
 * a calendar month (9%), a fortnight versus twice a month (9%) -- so the
 * nearest match wins and the tolerance only decides whether *anything*
 * matches.
 */
const CADENCE_TOLERANCE = 1.12;

/**
 * Instances read back from the newest end of a series. A series can run for
 * decades, and a bill whose frequency the user changed should be imported as
 * what it is now, not as the average of its history.
 */
const MAX_SAMPLED_INSTANCES = 13;

/** Minimum gaps -- two instances is a coincidence, three is a cadence. */
const MIN_GAPS = 2;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Whole days between two `YYYY-MM-DD` dates, or null if either is unusable. */
function daysBetween(from: string, to: string): number | null {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return null;
  }
  return Math.round((end - start) / MS_PER_DAY);
}

/** The frequency whose cycle is closest to `days`, by ratio, or null. */
export function cadenceForGap(days: number): FrequencyType | null {
  if (!Number.isFinite(days) || days <= 0) {
    return null;
  }

  let best: FrequencyType | null = null;
  let bestRatio = Number.POSITIVE_INFINITY;
  for (const [frequency, cycle] of Object.entries(CADENCE_DAYS)) {
    if (cycle <= 0) {
      continue;
    }
    const ratio = days > cycle ? days / cycle : cycle / days;
    if (ratio < bestRatio) {
      best = frequency as FrequencyType;
      bestRatio = ratio;
    }
  }
  return bestRatio <= CADENCE_TOLERANCE ? best : null;
}

/** One `BILL` row as cadence evidence: its due date and its instance number. */
export interface DatedInstance {
  readonly date: string | null;
  /** `iinst`, or null when the source has no instance numbering. */
  readonly instance: number | null;
}

/**
 * The rows to measure, oldest first, one per date, newest
 * `MAX_SAMPLED_INSTANCES` kept.
 */
function sampleInstances(
  instances: readonly DatedInstance[],
): { date: string; instance: number | null }[] {
  const byDate = new Map<string, number | null>();
  for (const { date, instance } of instances) {
    if (!date) {
      continue;
    }
    const kept = byDate.get(date);
    // Two rows on one date are one occurrence; keep the lower instance.
    if (
      kept === undefined ||
      (instance !== null && (kept === null || instance < kept))
    ) {
      byDate.set(date, instance);
    }
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(-MAX_SAMPLED_INSTANCES)
    .map(([date, instance]) => ({ date, instance }));
}

/**
 * Whether the sampled rows' instance numbers count occurrences: every one is
 * known and they rise strictly with the dates. Only then can the step between
 * two rows say how many occurrences their gap spans; anything else (a source
 * with no numbering, a constant, numbers out of date order) is read as one
 * occurrence per gap, which is how every series was read before issue #3080.
 */
function instancesCountOccurrences(
  sampled: readonly { instance: number | null }[],
): boolean {
  return sampled.every(
    (row, index) =>
      row.instance !== null &&
      (index === 0 || row.instance > (sampled[index - 1].instance as number)),
  );
}

/**
 * The cadence a series' rows agree on, or null when they do not.
 *
 * Each gap between consecutive rows is divided by the number of occurrences it
 * spans. Money does not keep a `BILL` row for every payment: issue #3080 had
 * monthly series (`frq` 3) holding only a few rows a year apart, which read as
 * yearly and outvoted the code. Their `iinst` still counts the payments in
 * between, so a 365-day gap from instance 12 to 24 is twelve monthly gaps.
 * Where the instance numbers cannot be trusted to count (see
 * `instancesCountOccurrences`), each gap is one occurrence.
 *
 * A strict majority of the sampled gaps has to read as the same frequency.
 * That is what makes a skipped occurrence harmless -- it produces one doubled
 * gap, which either matches a different frequency or matches nothing -- while
 * still refusing to answer for a series whose dates are simply irregular.
 * Refusing is not a failure here: the caller falls back to `BILL.frq`.
 */
export function inferFrequencyFromInstances(
  instances: readonly DatedInstance[],
): FrequencyType | null {
  const sampled = sampleInstances(instances);
  const counted = instancesCountOccurrences(sampled);

  const gaps = sampled
    .slice(1)
    .map((row, index) => {
      const previous = sampled[index];
      const days = daysBetween(previous.date, row.date);
      if (days === null) {
        return null;
      }
      const spanned = counted
        ? (row.instance as number) - (previous.instance as number)
        : 1;
      return days / spanned;
    })
    .filter((days): days is number => days !== null);
  if (gaps.length < MIN_GAPS) {
    return null;
  }

  const votes = new Map<FrequencyType, number>();
  for (const gap of gaps) {
    const cadence = cadenceForGap(gap);
    if (cadence !== null) {
      votes.set(cadence, (votes.get(cadence) ?? 0) + 1);
    }
  }

  const [winner, count] = [...votes.entries()].reduce<
    [FrequencyType | null, number]
  >((best, entry) => (entry[1] > best[1] ? entry : best), [null, 0]);
  return count * 2 > gaps.length ? winner : null;
}
