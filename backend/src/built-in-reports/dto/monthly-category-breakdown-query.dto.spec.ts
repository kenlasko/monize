import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { MonthlyCategoryBreakdownQueryDto } from "./monthly-category-breakdown-query.dto";

const ID = "11111111-1111-4111-8111-111111111111";

async function check(extra: Record<string, unknown>) {
  const dto = plainToInstance(MonthlyCategoryBreakdownQueryDto, {
    endDate: "2025-12-31",
    ...extra,
  });
  return { dto, errors: await validate(dto) };
}

describe("MonthlyCategoryBreakdownQueryDto", () => {
  it("accepts a request with no account filter (today's request)", async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.accountIds).toBeUndefined();
  });

  it("splits a comma-separated list of ids", async () => {
    const { dto, errors } = await check({ accountIds: `${ID}, ${ID}` });
    expect(errors).toEqual([]);
    expect(dto.accountIds).toEqual([ID, ID]);
  });

  it("refuses a non-UUID id", async () => {
    const { errors } = await check({ accountIds: "not-a-uuid" });
    expect(errors.map((e) => e.property)).toEqual(["accountIds"]);
  });

  it("refuses more than 200 ids", async () => {
    const { errors } = await check({
      accountIds: Array.from({ length: 201 }, () => ID).join(","),
    });
    expect(errors.map((e) => e.property)).toEqual(["accountIds"]);
  });
});

// The tag value filter of docs/specs/report-tag-key-breakdown.md section 11.5.1.
describe("MonthlyCategoryBreakdownQueryDto tag filter", () => {
  it("accepts a request with neither tag param (today's request)", async () => {
    const { dto, errors } = await check({});
    expect(errors).toEqual([]);
    expect(dto.tagKey).toBeUndefined();
    expect(dto.tagValue).toBeUndefined();
  });

  it("accepts a key and a value, trimmed", async () => {
    const { dto, errors } = await check({
      tagKey: " cc ",
      tagValue: " home ",
    });
    expect(errors).toEqual([]);
    expect(dto.tagKey).toBe("cc");
    expect(dto.tagValue).toBe("home");
  });

  it("refuses a key without a value", async () => {
    const { errors } = await check({ tagKey: "cc" });
    expect(errors.map((e) => e.property)).toEqual(["tagValue"]);
  });

  it("refuses a value without a key", async () => {
    const { errors } = await check({ tagValue: "home" });
    expect(errors.map((e) => e.property)).toEqual(["tagKey"]);
  });

  it.each([
    ["empty", ""],
    ["blank", "   "],
    ["a repeated key (array)", ["a", "b"]],
    ["too long", "x".repeat(101)],
  ])("refuses a %s tag value", async (_name, value) => {
    const { errors } = await check({ tagKey: "cc", tagValue: value });
    expect(errors.map((e) => e.property)).toContain("tagValue");
  });
});
