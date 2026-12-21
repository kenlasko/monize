import type { EmployeeOptionVesting } from '@/types/employee-options';

/**
 * The vesting schedule of an employee option grant, worked out the way the
 * server writes it (docs/specs/stock-options.md, 6.4 and 8): a first tranche
 * after N months, then equal percentage tranches every M months until the
 * whole grant has vested. Tranche n is `floor(quantity * percent / 100)`; the
 * last tranche takes whatever rounding left, so a Monize grant always vests its
 * whole quantity. Dates are calendar dates (`YYYY-MM-DD`) worked in strings, so
 * no time zone can move one.
 */

/** The longest schedule one grant may have (the backend's own bound). */
export const MAX_VESTING_TRANCHES = 480;

/** Within this many percentage points of 100 the schedule has vested it all. */
const PERCENT_REACHED_TOLERANCE = 0.005;

/** Guards a floor against a product like 48 x 25 / 100 landing at 11.999999. */
const FLOOR_EPSILON = 1e-9;

export interface VestingTranche {
  /** `YYYY-MM-DD` */
  date: string;
  quantity: number;
}

export type VestingScheduleIssue = 'invalidInput' | 'tooManyTranches' | 'vestAfterExpiry';

export interface VestingSchedule {
  tranches: VestingTranche[];
  /** Why the schedule cannot be written; null when it can. */
  issue: VestingScheduleIssue | null;
  /** The first tranche dated after the expiry, for the message that names it. */
  lateTranche: VestingTranche | null;
}

/** The presets of the grant form; `custom` leaves the four numbers to the person. */
export type VestingPresetId = 'yearly' | 'monthly' | 'quarterly' | 'custom';

export const VESTING_PRESETS: Record<Exclude<VestingPresetId, 'custom'>, EmployeeOptionVesting> = {
  // 25% after a year, then the rest in equal tranches of the remaining 75%.
  yearly: { firstVestMonths: 12, firstVestPercent: 25, nextVestPercent: 25, nextVestPeriodMonths: 12 },
  // 75 / 36 to the ten decimals the server accepts (2.0833333333).
  monthly: { firstVestMonths: 12, firstVestPercent: 25, nextVestPercent: 2.0833333333, nextVestPeriodMonths: 1 },
  quarterly: { firstVestMonths: 12, firstVestPercent: 25, nextVestPercent: 6.25, nextVestPeriodMonths: 3 },
};

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Whether `value` is a real `YYYY-MM-DD` calendar date. */
export function isCalendarDate(value: string | null | undefined): value is string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/**
 * `date` plus whole months, with the day clamped to the month's end (31 Jan
 * plus one month is 28 or 29 Feb). Counted from the date given, so a schedule
 * measured from one grant date never drifts earlier month after month.
 */
export function addMonthsClamped(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const index = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  const clamped = Math.min(day, daysInMonth(nextYear, nextMonth));
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

/** The vesting numbers a preset stands for, or null for `custom`. */
export function presetVesting(id: VestingPresetId): EmployeeOptionVesting | null {
  return id === 'custom' ? null : { ...VESTING_PRESETS[id] };
}

/** The preset whose four numbers these are, else `custom`. */
export function presetOfVesting(vesting: EmployeeOptionVesting): VestingPresetId {
  for (const id of ['yearly', 'monthly', 'quarterly'] as const) {
    const preset = VESTING_PRESETS[id];
    if (
      preset.firstVestMonths === vesting.firstVestMonths &&
      preset.firstVestPercent === vesting.firstVestPercent &&
      preset.nextVestPercent === vesting.nextVestPercent &&
      preset.nextVestPeriodMonths === vesting.nextVestPeriodMonths
    ) {
      return id;
    }
  }
  return 'custom';
}

/** The contract's bounds on the four numbers. */
export function vestingBoundsOk(vesting: EmployeeOptionVesting): boolean {
  const { firstVestMonths, firstVestPercent, nextVestPercent, nextVestPeriodMonths } = vesting;
  return (
    Number.isInteger(firstVestMonths) &&
    firstVestMonths >= 0 &&
    firstVestMonths <= 120 &&
    firstVestPercent > 0 &&
    firstVestPercent <= 100 &&
    nextVestPercent >= 0 &&
    nextVestPercent <= 100 &&
    Number.isInteger(nextVestPeriodMonths) &&
    nextVestPeriodMonths >= 1 &&
    nextVestPeriodMonths <= 120 &&
    // 0% after the first tranche only when the first tranche is everything.
    (nextVestPercent > 0 || firstVestPercent === 100)
  );
}

/**
 * The tranches the server will write for a grant, and whether they can be
 * written. Mirrors the backend's `buildVestingSchedule`: the grant is fully
 * vested when the percentages come within 0.005 of 100 (so 75 / 36 entered to
 * four places adds no stray tranche), a tranche that floors to no options is
 * left out, and a tranche dated after the expiry is refused.
 */
export function buildVestingSchedule(input: {
  grantDate: string;
  expirationDate: string;
  quantity: number;
  vesting: EmployeeOptionVesting;
}): VestingSchedule {
  const { grantDate, expirationDate, quantity, vesting } = input;
  const invalid: VestingSchedule = { tranches: [], issue: 'invalidInput', lateTranche: null };
  if (
    !isCalendarDate(grantDate) ||
    !isCalendarDate(expirationDate) ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !Number.isInteger(quantity) ||
    !vestingBoundsOk(vesting)
  ) {
    return invalid;
  }

  const { firstVestMonths, firstVestPercent, nextVestPercent, nextVestPeriodMonths } = vesting;
  const percents = [firstVestPercent];
  let reached = firstVestPercent;
  while (100 - reached > PERCENT_REACHED_TOLERANCE) {
    if (percents.length >= MAX_VESTING_TRANCHES) {
      return { tranches: [], issue: 'tooManyTranches', lateTranche: null };
    }
    percents.push(nextVestPercent);
    reached += nextVestPercent;
  }

  const tranches: VestingTranche[] = [];
  let vested = 0;
  percents.forEach((percent, index) => {
    const date = addMonthsClamped(grantDate, firstVestMonths + index * nextVestPeriodMonths);
    const units =
      index === percents.length - 1
        ? quantity - vested
        : Math.min(Math.floor((quantity * percent) / 100 + FLOOR_EPSILON), quantity - vested);
    vested += units;
    if (units > 0) tranches.push({ date, quantity: units });
  });
  if (tranches.length === 0) return invalid;

  const lateTranche = tranches.find((tranche) => tranche.date > expirationDate) ?? null;
  return { tranches, issue: lateTranche ? 'vestAfterExpiry' : null, lateTranche };
}
