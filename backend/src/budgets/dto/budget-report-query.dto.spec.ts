import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";

import {
  BudgetReportMonthsQueryDto,
  BudgetReportQueryDto,
  reportMonthsOf,
} from "./budget-report-query.dto";

const validate = (
  query: Record<string, unknown>,
  dto:
    | typeof BudgetReportQueryDto
    | typeof BudgetReportMonthsQueryDto = BudgetReportQueryDto,
) =>
  validateSync(plainToInstance(dto, query), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

const propertiesInError = (
  query: Record<string, unknown>,
  dto?: typeof BudgetReportQueryDto | typeof BudgetReportMonthsQueryDto,
) => validate(query, dto).map((e) => e.property);

describe("BudgetReportQueryDto", () => {
  it("keeps the months form working, 1 to 24", () => {
    expect(validate({ months: "12" })).toHaveLength(0);
    expect(propertiesInError({ months: "25" })).toEqual(["months"]);
    expect(propertiesInError({ months: "0" })).toEqual(["months"]);
  });

  it("accepts a window of months, a single month and a 60-month one", () => {
    expect(
      validate({ startMonth: "2025-12", endMonth: "2026-11" }),
    ).toHaveLength(0);
    expect(
      validate({ startMonth: "2026-11", endMonth: "2026-11" }),
    ).toHaveLength(0);
    expect(
      validate({ startMonth: "2021-12", endMonth: "2026-11" }),
    ).toHaveLength(0);
  });

  it("accepts endMonth alone (All Time)", () => {
    expect(validate({ endMonth: "2026-11" })).toHaveLength(0);
  });

  it("rejects a malformed month", () => {
    for (const bad of ["2026-13", "2026-00", "2026-1", "26-11", "2026-11-01"]) {
      expect(
        propertiesInError({ startMonth: bad, endMonth: "2026-11" }),
      ).toEqual(["startMonth"]);
      expect(propertiesInError({ endMonth: bad })).toEqual(["endMonth"]);
    }
  });

  it("rejects a year outside 1900-2100", () => {
    expect(propertiesInError({ endMonth: "1899-12" })).toEqual(["endMonth"]);
    expect(propertiesInError({ endMonth: "2101-01" })).toEqual(["endMonth"]);
    expect(
      validate({ startMonth: "1900-01", endMonth: "1900-12" }),
    ).toHaveLength(0);
  });

  it("rejects a repeated key, which arrives as an array", () => {
    expect(propertiesInError({ endMonth: ["2026-10", "2026-11"] })).toEqual([
      "endMonth",
    ]);
  });

  it("rejects a start after the end", () => {
    expect(
      propertiesInError({ startMonth: "2026-12", endMonth: "2026-11" }),
    ).toEqual(["endMonth"]);
  });

  it("rejects a window over 1200 months and accepts one of exactly 1200", () => {
    expect(
      propertiesInError({ startMonth: "1926-11", endMonth: "2026-11" }),
    ).toEqual(["endMonth"]);
    expect(
      validate({ startMonth: "1926-12", endMonth: "2026-11" }),
    ).toHaveLength(0);
  });

  it("requires endMonth with startMonth", () => {
    expect(propertiesInError({ startMonth: "2026-01" })).toEqual(["endMonth"]);
  });

  it("refuses an unknown field", () => {
    expect(propertiesInError({ endMonth: "2026-11", window: "x" })).toEqual([
      "window",
    ]);
  });

  it("the health-score DTO takes the window and nothing else", () => {
    expect(
      validate(
        { startMonth: "2026-01", endMonth: "2026-11" },
        BudgetReportMonthsQueryDto,
      ),
    ).toHaveLength(0);
    expect(
      propertiesInError({ months: "6" }, BudgetReportMonthsQueryDto),
    ).toEqual(["months"]);
  });
});

describe("reportMonthsOf", () => {
  it("is undefined for the months form", () => {
    expect(reportMonthsOf({})).toBeUndefined();
    expect(reportMonthsOf({ startMonth: "", endMonth: "" })).toBeUndefined();
  });

  it("reads an empty field as absent", () => {
    expect(reportMonthsOf({ startMonth: "", endMonth: "2026-11" })).toEqual({
      startMonth: undefined,
      endMonth: "2026-11",
    });
  });
});
