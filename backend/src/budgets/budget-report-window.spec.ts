import { BadRequestException } from "@nestjs/common";
import { DataSource } from "typeorm";
import {
  MAX_BUDGET_REPORT_MONTHS,
  monthSpan,
  resolveBudgetReportWindow,
  shiftMonthKey,
  trailingWindow,
  windowEndYMD,
  windowMonthKeys,
} from "./budget-report-window";
import { BudgetPeriod } from "./entities/budget-period.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("budget report window", () => {
  let periods: { findOne: jest.Mock };
  let dataSource: DataSource;

  beforeEach(() => {
    periods = { findOne: jest.fn().mockResolvedValue(null) };
    ({ dataSource } = createScopedDbMocks([
      [BudgetPeriod, periods as never],
    ]) as unknown as { dataSource: DataSource });
  });

  const budget = { id: "budget-1", periodStart: "2024-03-01" };

  it("steps months across a year boundary", () => {
    expect(shiftMonthKey("2026-01", -1)).toBe("2025-12");
    expect(shiftMonthKey("2026-11", -59)).toBe("2021-12");
    expect(shiftMonthKey("2025-12", 1)).toBe("2026-01");
    expect(monthSpan("2021-12", "2026-11")).toBe(60);
  });

  it("lists every month of a window and ends on the month's last day", () => {
    const window = { startMonth: "2023-12", endMonth: "2024-02" };
    expect(windowMonthKeys(window)).toEqual(["2023-12", "2024-01", "2024-02"]);
    expect(windowEndYMD(window)).toBe("2024-02-29");
  });

  it("makes the months form a trailing window ending this month", () => {
    const window = trailingWindow(12);
    expect(monthSpan(window.startMonth, window.endMonth)).toBe(12);
  });

  it("keeps an explicit window as given", async () => {
    await expect(
      resolveBudgetReportWindow(dataSource, budget, {
        startMonth: "2021-12",
        endMonth: "2026-11",
      }),
    ).resolves.toEqual({ startMonth: "2021-12", endMonth: "2026-11" });
    expect(periods.findOne).not.toHaveBeenCalled();
  });

  it("refuses a start after the end", async () => {
    await expect(
      resolveBudgetReportWindow(dataSource, budget, {
        startMonth: "2026-12",
        endMonth: "2026-11",
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("starts All Time at the budget's own start when no period is older", async () => {
    periods.findOne.mockResolvedValue({ periodStart: "2024-05-01" });
    await expect(
      resolveBudgetReportWindow(dataSource, budget, { endMonth: "2026-11" }),
    ).resolves.toEqual({ startMonth: "2024-03", endMonth: "2026-11" });
  });

  it("starts All Time at an older stored period", async () => {
    periods.findOne.mockResolvedValue({ periodStart: "2023-07-01" });
    await expect(
      resolveBudgetReportWindow(dataSource, budget, { endMonth: "2026-11" }),
    ).resolves.toEqual({ startMonth: "2023-07", endMonth: "2026-11" });
  });

  it("caps All Time at the work bound", async () => {
    const window = await resolveBudgetReportWindow(
      dataSource,
      { id: "budget-1", periodStart: "1900-01-01" },
      { endMonth: "2026-11" },
    );
    expect(monthSpan(window.startMonth, window.endMonth)).toBe(
      MAX_BUDGET_REPORT_MONTHS,
    );
  });

  it("never starts All Time after its end", async () => {
    await expect(
      resolveBudgetReportWindow(dataSource, budget, { endMonth: "2023-01" }),
    ).resolves.toEqual({ startMonth: "2023-01", endMonth: "2023-01" });
  });
});
