import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { IncomeVsExpensesQueryDto } from "./income-vs-expenses-query.dto";

describe("IncomeVsExpensesQueryDto includeRealizedGains (issue #3076)", () => {
  async function check(extra: Record<string, unknown>) {
    const dto = plainToInstance(IncomeVsExpensesQueryDto, {
      endDate: "2025-12-31",
      ...extra,
    });
    return { dto, errors: await validate(dto) };
  }

  it("is optional (today's request)", async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.includeRealizedGains).toBeUndefined();
  });

  it.each([
    ["true", true],
    ["false", false],
    [true, true],
  ])("reads %p as %p", async (raw, expected) => {
    const { dto, errors } = await check({ includeRealizedGains: raw });
    expect(errors).toEqual([]);
    expect(dto.includeRealizedGains).toBe(expected);
  });

  it("refuses anything that is not a boolean", async () => {
    const { errors } = await check({ includeRealizedGains: "yes" });
    expect(errors.map((e) => e.property)).toEqual(["includeRealizedGains"]);
  });
});
