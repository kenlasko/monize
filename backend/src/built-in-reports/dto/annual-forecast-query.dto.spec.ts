import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { AnnualForecastQueryDto } from "./annual-forecast-query.dto";

describe("AnnualForecastQueryDto (issue #3396)", () => {
  /** The query as Express hands it over: every value a string. */
  async function check(extra: Record<string, unknown> = {}) {
    const dto = plainToInstance(AnnualForecastQueryDto, {
      budgetId: "3f0c1f6e-3b1a-4c1e-9d8e-2f7a5b6c7d8e",
      year: "2027",
      ...extra,
    });
    const errors = await validate(dto);
    return { dto, refused: errors.map((e) => e.property) };
  }

  it("reads the year as a number and leaves the realized gains off", async () => {
    const { dto, refused } = await check();
    expect(refused).toEqual([]);
    expect(dto.year).toBe(2027);
    expect(dto.includeRealizedGains).toBeUndefined();
  });

  it.each([
    ["true", true],
    ["false", false],
    ["", false],
    [true, true],
    [false, false],
  ])("reads includeRealizedGains %p as %p", async (raw, expected) => {
    const { dto, refused } = await check({ includeRealizedGains: raw });
    expect(refused).toEqual([]);
    expect(dto.includeRealizedGains).toBe(expected);
  });

  it.each(["yes", "1", ["true", "false"]])(
    "refuses includeRealizedGains %p",
    async (raw) => {
      const { refused } = await check({ includeRealizedGains: raw });
      expect(refused).toEqual(["includeRealizedGains"]);
    },
  );

  it.each(["1900", "2100"])("accepts the year %p", async (year) => {
    expect((await check({ year })).refused).toEqual([]);
  });

  it.each(["1899", "2101", "2027.5", "next", "", undefined])(
    "refuses the year %p",
    async (year) => {
      expect((await check({ year })).refused).toEqual(["year"]);
    },
  );

  it.each(["not-a-uuid", "", undefined])(
    "refuses the budgetId %p",
    async (budgetId) => {
      expect((await check({ budgetId })).refused).toEqual(["budgetId"]);
    },
  );
});
