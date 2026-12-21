import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { EmployeeOptionVestingDto } from "./employee-option.dto";

const vesting = (nextVestPercent: number) =>
  plainToInstance(EmployeeOptionVestingDto, {
    firstVestMonths: 12,
    firstVestPercent: 25,
    nextVestPercent,
    nextVestPeriodMonths: 1,
  });

describe("EmployeeOptionVestingDto", () => {
  // The client's monthly preset: 75% over 36 months, to ten places. Four
  // places (2.0833) floors a 48-unit grant's monthly tranche to 0.
  it("accepts a percentage to ten decimal places", async () => {
    expect(await validate(vesting(2.0833333333))).toEqual([]);
  });

  it("refuses a percentage past ten decimal places", async () => {
    const errors = await validate(vesting(75 / 36));
    expect(errors.map((e) => e.property)).toEqual(["nextVestPercent"]);
  });
});
