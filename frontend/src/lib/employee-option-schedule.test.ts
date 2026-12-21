import { describe, it, expect } from 'vitest';
import {
  addMonthsClamped,
  buildVestingSchedule,
  isCalendarDate,
  presetOfVesting,
  presetVesting,
  vestingBoundsOk,
} from './employee-option-schedule';

const base = { grantDate: '2024-01-15', expirationDate: '2034-01-15' };
const sum = (tranches: { quantity: number }[]) => tranches.reduce((n, t) => n + t.quantity, 0);

describe('addMonthsClamped', () => {
  it('keeps the day when the month has it', () => {
    expect(addMonthsClamped('2024-01-15', 12)).toBe('2025-01-15');
    expect(addMonthsClamped('2024-11-15', 3)).toBe('2025-02-15');
  });

  it('clamps to the end of a shorter month', () => {
    expect(addMonthsClamped('2023-01-31', 1)).toBe('2023-02-28');
    expect(addMonthsClamped('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonthsClamped('2023-11-30', 3)).toBe('2024-02-29');
  });

  it('counts from the date given, so the day does not drift earlier', () => {
    expect(addMonthsClamped('2023-01-31', 2)).toBe('2023-03-31');
  });

  it('adds zero months as the same day', () => {
    expect(addMonthsClamped('2024-02-29', 0)).toBe('2024-02-29');
  });
});

describe('isCalendarDate', () => {
  it('accepts real dates only', () => {
    expect(isCalendarDate('2024-02-29')).toBe(true);
    expect(isCalendarDate('2023-02-29')).toBe(false);
    expect(isCalendarDate('2023-13-01')).toBe(false);
    expect(isCalendarDate('')).toBe(false);
    expect(isCalendarDate(undefined)).toBe(false);
  });
});

describe('buildVestingSchedule', () => {
  it('vests 25% after a year, then yearly', () => {
    const schedule = buildVestingSchedule({ ...base, quantity: 100, vesting: presetVesting('yearly')! });
    expect(schedule.issue).toBeNull();
    expect(schedule.tranches).toEqual([
      { date: '2025-01-15', quantity: 25 },
      { date: '2026-01-15', quantity: 25 },
      { date: '2027-01-15', quantity: 25 },
      { date: '2028-01-15', quantity: 25 },
    ]);
  });

  it('vests the rest monthly after the first year', () => {
    const schedule = buildVestingSchedule({ ...base, quantity: 48, vesting: presetVesting('monthly')! });
    expect(schedule.issue).toBeNull();
    expect(schedule.tranches).toHaveLength(37);
    expect(schedule.tranches[0]).toEqual({ date: '2025-01-15', quantity: 12 });
    expect(schedule.tranches[1]).toEqual({ date: '2025-02-15', quantity: 1 });
    expect(schedule.tranches[36].date).toBe('2028-01-15');
    expect(sum(schedule.tranches)).toBe(48);
  });

  it('vests the rest quarterly after the first year', () => {
    const schedule = buildVestingSchedule({ ...base, quantity: 100, vesting: presetVesting('quarterly')! });
    expect(schedule.tranches).toHaveLength(13);
    expect(schedule.tranches[0]).toEqual({ date: '2025-01-15', quantity: 25 });
    expect(schedule.tranches[1]).toEqual({ date: '2025-04-15', quantity: 6 });
    expect(schedule.tranches[12].date).toBe('2028-01-15');
    expect(sum(schedule.tranches)).toBe(100);
  });

  it('vests everything at once when the first tranche is 100%', () => {
    const schedule = buildVestingSchedule({
      ...base,
      quantity: 77,
      vesting: { firstVestMonths: 6, firstVestPercent: 100, nextVestPercent: 0, nextVestPeriodMonths: 12 },
    });
    expect(schedule.issue).toBeNull();
    expect(schedule.tranches).toEqual([{ date: '2024-07-15', quantity: 77 }]);
  });

  it('floors each tranche and gives the last one the remainder', () => {
    const schedule = buildVestingSchedule({ ...base, quantity: 50, vesting: presetVesting('yearly')! });
    expect(schedule.tranches.map((t) => t.quantity)).toEqual([12, 12, 12, 14]);
    expect(sum(schedule.tranches)).toBe(50);
  });

  it('clamps month ends from the grant date', () => {
    const schedule = buildVestingSchedule({
      grantDate: '2023-01-31',
      expirationDate: '2030-01-31',
      quantity: 100,
      vesting: { firstVestMonths: 1, firstVestPercent: 50, nextVestPercent: 25, nextVestPeriodMonths: 1 },
    });
    expect(schedule.tranches.map((t) => t.date)).toEqual(['2023-02-28', '2023-03-31', '2023-04-30']);
  });

  it('refuses a tranche dated after the expiry and names it', () => {
    const schedule = buildVestingSchedule({
      ...base,
      expirationDate: '2026-06-01',
      quantity: 100,
      vesting: presetVesting('yearly')!,
    });
    expect(schedule.issue).toBe('vestAfterExpiry');
    expect(schedule.lateTranche).toEqual({ date: '2027-01-15', quantity: 25 });
  });

  it('allows a tranche on the expiry day', () => {
    const schedule = buildVestingSchedule({
      ...base,
      expirationDate: '2028-01-15',
      quantity: 100,
      vesting: presetVesting('yearly')!,
    });
    expect(schedule.issue).toBeNull();
  });

  it('leaves out a tranche that floors to no options, as the server does', () => {
    const schedule = buildVestingSchedule({ ...base, quantity: 3, vesting: presetVesting('yearly')! });
    expect(schedule.issue).toBeNull();
    expect(schedule.tranches).toEqual([{ date: '2028-01-15', quantity: 3 }]);
  });

  it('treats a percentage entered to four places as reaching 100', () => {
    const schedule = buildVestingSchedule({
      ...base,
      quantity: 480,
      vesting: { firstVestMonths: 12, firstVestPercent: 25, nextVestPercent: 2.0833, nextVestPeriodMonths: 1 },
    });
    expect(schedule.tranches).toHaveLength(37);
    expect(schedule.tranches[1].quantity).toBe(9);
    expect(sum(schedule.tranches)).toBe(480);
  });

  it('refuses a schedule longer than the preview allows', () => {
    const schedule = buildVestingSchedule({
      ...base,
      quantity: 100000,
      vesting: { firstVestMonths: 0, firstVestPercent: 1, nextVestPercent: 0.01, nextVestPeriodMonths: 1 },
    });
    expect(schedule.issue).toBe('tooManyTranches');
  });

  it('refuses input outside the contract', () => {
    const vesting = presetVesting('yearly')!;
    expect(buildVestingSchedule({ ...base, quantity: 0, vesting }).issue).toBe('invalidInput');
    expect(buildVestingSchedule({ ...base, quantity: 10.5, vesting }).issue).toBe('invalidInput');
    expect(buildVestingSchedule({ ...base, grantDate: '2024-02-30', quantity: 10, vesting }).issue).toBe('invalidInput');
    expect(
      buildVestingSchedule({ ...base, quantity: 10, vesting: { ...vesting, nextVestPercent: 0 } }).issue,
    ).toBe('invalidInput');
  });
});

describe('presets', () => {
  it('round trips through presetOfVesting', () => {
    for (const id of ['yearly', 'monthly', 'quarterly'] as const) {
      expect(presetOfVesting(presetVesting(id)!)).toBe(id);
    }
    expect(presetVesting('custom')).toBeNull();
    expect(presetOfVesting({ ...presetVesting('yearly')!, firstVestPercent: 30 })).toBe('custom');
  });

  it('checks the contract bounds', () => {
    const vesting = presetVesting('yearly')!;
    expect(vestingBoundsOk(vesting)).toBe(true);
    expect(vestingBoundsOk({ ...vesting, firstVestMonths: 121 })).toBe(false);
    expect(vestingBoundsOk({ ...vesting, firstVestPercent: 0 })).toBe(false);
    expect(vestingBoundsOk({ ...vesting, nextVestPeriodMonths: 0 })).toBe(false);
    expect(vestingBoundsOk({ ...vesting, firstVestPercent: 100, nextVestPercent: 0 })).toBe(true);
  });
});
