import { BadRequestException } from "@nestjs/common";
import { addMonthsClamped } from "../common/recurrence";
import { tr } from "../i18n/translate";

/**
 * The vesting schedule of a Monize employee option grant
 * (`docs/specs/stock-options.md` section 8 and section 14, choices 3 and 5),
 * in the shape Money's Employee Stock Option wizard asks for: a first tranche
 * of `firstVestPercent` `firstVestMonths` after the grant date, then tranches
 * of `nextVestPercent` every `nextVestPeriodMonths` until 100% is reached.
 *
 * - Each tranche is `floor(quantity x percent / 100)` whole units; the LAST
 *   tranche takes whatever that rounding left, so a grant written here always
 *   vests its whole quantity (Money's own imported schedules keep the rows
 *   Money wrote, which may vest less: spec section 11).
 * - Every date is the grant date plus a whole number of months, clamped to
 *   the month's length and counted from the grant date, so a grant of
 *   31 January vests on 28 (or 29) February and 31 March, never drifting.
 * - 100% is reached when the tranches' percentages sum to within 0.005 of 100,
 *   so a percentage entered to four places (75 / 36 as 2.0833) does not add a
 *   stray tranche of the rounding's few thousandths of a percent.
 * - A tranche of zero units (a small grant at a small percentage) is left out:
 *   it vests nothing.
 * - A tranche dated after the expiration date is refused, naming both dates.
 *
 * Pure: the grant writer calls it inside its transaction before any write.
 */
export interface VestingScheduleInput {
  readonly grantDate: string;
  readonly quantity: number;
  readonly expirationDate: string;
  readonly firstVestMonths: number;
  readonly firstVestPercent: number;
  readonly nextVestPercent: number;
  readonly nextVestPeriodMonths: number;
}

export interface VestingTranche {
  readonly date: string;
  readonly quantity: number;
}

/** Within this many percentage points of 100 the schedule has vested it all. */
const PERCENT_REACHED_TOLERANCE = 0.005;

/**
 * The most tranches one schedule may write: forty years of monthly vests.
 * A bound on the rows one request writes, not a product rule.
 */
export const MAX_VESTING_TRANCHES = 480;

/** Guards a floor against a product like 48 x 25 / 100 landing at 11.999999. */
const FLOOR_EPSILON = 1e-9;

function invalidSchedule(): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.securities.employeeOptionScheduleInvalid",
      "The vesting schedule never reaches 100%. Enter a next tranche percentage above zero, or vest 100% in the first tranche.",
    ),
  );
}

/** The percentage of each tranche, in order, the last one taking the rest. */
function tranchePercents(input: VestingScheduleInput): number[] {
  const first = input.firstVestPercent;
  const next = input.nextVestPercent;
  if (!(first > 0) || first > 100) throw invalidSchedule();
  const percents = [first];
  let reached = first;
  while (100 - reached > PERCENT_REACHED_TOLERANCE) {
    if (!(next > 0)) throw invalidSchedule();
    if (percents.length >= MAX_VESTING_TRANCHES) {
      throw new BadRequestException(
        tr(
          "errors.securities.employeeOptionScheduleTooLong",
          `A vesting schedule may have at most ${MAX_VESTING_TRANCHES} tranches. Raise the next tranche percentage or lengthen its period.`,
          { max: MAX_VESTING_TRANCHES },
        ),
      );
    }
    percents.push(next);
    reached += next;
  }
  return percents;
}

/** The tranches the grant writes, in date order. Refuses before any write. */
export function buildVestingSchedule(
  input: VestingScheduleInput,
): VestingTranche[] {
  const quantity = Math.round(input.quantity);
  const percents = tranchePercents(input);
  const tranches: VestingTranche[] = [];
  let vested = 0;
  percents.forEach((percent, index) => {
    const months =
      input.firstVestMonths + index * Math.max(input.nextVestPeriodMonths, 0);
    const date = addMonthsClamped(input.grantDate, months);
    const last = index === percents.length - 1;
    const units = last
      ? quantity - vested
      : Math.min(
          Math.floor((quantity * percent) / 100 + FLOOR_EPSILON),
          quantity - vested,
        );
    vested += units;
    if (units > 0) tranches.push({ date, quantity: units });
  });

  const late = tranches.find((t) => t.date > input.expirationDate);
  if (late) {
    throw new BadRequestException(
      tr(
        "errors.securities.employeeOptionTrancheAfterExpiry",
        `A tranche of this schedule vests on ${late.date}, after the grant expires on ${input.expirationDate}. Shorten the schedule or move the expiration date.`,
        { vestDate: late.date, expirationDate: input.expirationDate },
      ),
    );
  }
  return tranches;
}
