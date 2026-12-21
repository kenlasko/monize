import { BadRequestException } from "@nestjs/common";
import {
  buildVestingSchedule,
  VestingScheduleInput,
} from "./employee-option-schedule.util";

const BASE: VestingScheduleInput = {
  grantDate: "2026-03-15",
  quantity: 1000,
  expirationDate: "2036-03-15",
  firstVestMonths: 12,
  firstVestPercent: 25,
  nextVestPercent: 25,
  nextVestPeriodMonths: 12,
};

const sum = (tranches: { quantity: number }[]) =>
  tranches.reduce((total, t) => total + t.quantity, 0);

describe("buildVestingSchedule", () => {
  it("vests 25% after 12 months, then 25% yearly", () => {
    expect(buildVestingSchedule(BASE)).toEqual([
      { date: "2027-03-15", quantity: 250 },
      { date: "2028-03-15", quantity: 250 },
      { date: "2029-03-15", quantity: 250 },
      { date: "2030-03-15", quantity: 250 },
    ]);
  });

  it("vests a 25% cliff, then monthly to 48 months", () => {
    const tranches = buildVestingSchedule({
      ...BASE,
      quantity: 4800,
      nextVestPercent: 75 / 36,
      nextVestPeriodMonths: 1,
    });
    expect(tranches).toHaveLength(37);
    expect(tranches[0]).toEqual({ date: "2027-03-15", quantity: 1200 });
    expect(tranches[1]).toEqual({ date: "2027-04-15", quantity: 100 });
    expect(tranches[36].date).toBe("2030-03-15");
    expect(sum(tranches)).toBe(4800);
  });

  it("does not add a stray tranche for a percentage entered to four places", () => {
    const tranches = buildVestingSchedule({
      ...BASE,
      quantity: 4800,
      nextVestPercent: 2.0833,
      nextVestPeriodMonths: 1,
    });
    expect(tranches).toHaveLength(37);
    expect(tranches[36].date).toBe("2030-03-15");
    expect(sum(tranches)).toBe(4800);
  });

  it("vests quarterly", () => {
    const tranches = buildVestingSchedule({
      ...BASE,
      quantity: 800,
      firstVestMonths: 3,
      firstVestPercent: 12.5,
      nextVestPercent: 12.5,
      nextVestPeriodMonths: 3,
    });
    expect(tranches.map((t) => t.date)).toEqual([
      "2026-06-15",
      "2026-09-15",
      "2026-12-15",
      "2027-03-15",
      "2027-06-15",
      "2027-09-15",
      "2027-12-15",
      "2028-03-15",
    ]);
    expect(tranches.every((t) => t.quantity === 100)).toBe(true);
  });

  it("vests 100% at once", () => {
    expect(
      buildVestingSchedule({
        ...BASE,
        firstVestMonths: 0,
        firstVestPercent: 100,
        nextVestPercent: 0,
      }),
    ).toEqual([{ date: "2026-03-15", quantity: 1000 }]);
  });

  it("puts the rounding remainder into the last tranche", () => {
    const tranches = buildVestingSchedule({ ...BASE, quantity: 50 });
    expect(tranches.map((t) => t.quantity)).toEqual([12, 12, 12, 14]);
    expect(sum(tranches)).toBe(50);
  });

  it("caps an overshooting last percentage at what is left", () => {
    const tranches = buildVestingSchedule({
      ...BASE,
      firstVestPercent: 60,
      nextVestPercent: 60,
    });
    expect(tranches.map((t) => t.quantity)).toEqual([600, 400]);
  });

  it("clamps month ends from 31 January without drifting", () => {
    const tranches = buildVestingSchedule({
      ...BASE,
      grantDate: "2027-01-31",
      quantity: 400,
      firstVestMonths: 1,
      firstVestPercent: 25,
      nextVestPercent: 25,
      nextVestPeriodMonths: 1,
      expirationDate: "2037-01-31",
    });
    expect(tranches.map((t) => t.date)).toEqual([
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
  });

  it("clamps to 29 February in a leap year", () => {
    const [first] = buildVestingSchedule({
      ...BASE,
      grantDate: "2027-01-31",
      firstVestMonths: 13,
      expirationDate: "2037-01-31",
    });
    expect(first.date).toBe("2028-02-29");
  });

  it("leaves out a tranche of zero units", () => {
    const tranches = buildVestingSchedule({
      ...BASE,
      quantity: 3,
      firstVestPercent: 10,
      nextVestPercent: 10,
      nextVestPeriodMonths: 1,
    });
    expect(sum(tranches)).toBe(3);
    expect(tranches.every((t) => t.quantity > 0)).toBe(true);
  });

  it("refuses a tranche after the expiration date, naming both dates", () => {
    expect(() =>
      buildVestingSchedule({ ...BASE, expirationDate: "2029-12-31" }),
    ).toThrow(
      "A tranche of this schedule vests on 2030-03-15, after the grant expires on 2029-12-31.",
    );
  });

  it("refuses a schedule that never reaches 100%", () => {
    expect(() => buildVestingSchedule({ ...BASE, nextVestPercent: 0 })).toThrow(
      BadRequestException,
    );
  });

  it("refuses a schedule of too many tranches", () => {
    expect(() =>
      buildVestingSchedule({
        ...BASE,
        expirationDate: "2999-01-01",
        firstVestPercent: 1,
        nextVestPercent: 0.1,
        nextVestPeriodMonths: 1,
      }),
    ).toThrow(/at most 480 tranches/);
  });
});
