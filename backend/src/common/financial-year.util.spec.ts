import { addDaysYMD } from "./date-utils";
import {
  DEFAULT_FINANCIAL_YEAR_START_MONTH,
  financialYearOf,
  financialYearRange,
  normalizeFinancialYearStartMonth,
} from "./financial-year.util";

describe("financial-year.util", () => {
  describe("financialYearRange", () => {
    it("names an Australian financial year by the year it ends in", () => {
      expect(financialYearRange(2026, 7)).toEqual({
        startDate: "2025-07-01",
        endDate: "2026-06-30",
      });
    });

    it("is the calendar year with a January start", () => {
      expect(financialYearRange(2026, 1)).toEqual({
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
    });

    it("ends on the last day of February in a leap year (March start)", () => {
      expect(financialYearRange(2024, 3)).toEqual({
        startDate: "2023-03-01",
        endDate: "2024-02-29",
      });
    });

    it("handles an April start (UK-style months)", () => {
      expect(financialYearRange(2027, 4)).toEqual({
        startDate: "2026-04-01",
        endDate: "2027-03-31",
      });
    });

    it("falls back to the default month for an invalid start month", () => {
      expect(financialYearRange(2026, 13)).toEqual(
        financialYearRange(2026, DEFAULT_FINANCIAL_YEAR_START_MONTH),
      );
    });
  });

  describe("financialYearOf", () => {
    it.each([
      ["2025-06-30", 7, 2025],
      ["2025-07-01", 7, 2026],
      ["2026-06-30", 7, 2026],
      ["2026-12-31", 7, 2027],
      ["2026-01-01", 1, 2026],
      ["2026-12-31", 1, 2026],
      ["2026-03-31", 4, 2026],
      ["2026-04-01", 4, 2027],
    ])("%s with start month %i is FY%i", (ymd, month, fy) => {
      expect(financialYearOf(ymd, month)).toBe(fy);
    });

    it("is the inverse of financialYearRange at both ends", () => {
      for (let month = 1; month <= 12; month++) {
        const { startDate, endDate } = financialYearRange(2026, month);
        expect(financialYearOf(startDate, month)).toBe(2026);
        expect(financialYearOf(endDate, month)).toBe(2026);
        expect(financialYearOf(addDaysYMD(endDate, 1), month)).toBe(2027);
      }
    });
  });

  describe("normalizeFinancialYearStartMonth", () => {
    it.each([1, 7, 12])("keeps %i", (m) => {
      expect(normalizeFinancialYearStartMonth(m)).toBe(m);
    });

    it.each([0, 13, 6.5, null, undefined, "7"])(
      "replaces %p with the default",
      (m) => {
        expect(normalizeFinancialYearStartMonth(m)).toBe(
          DEFAULT_FINANCIAL_YEAR_START_MONTH,
        );
      },
    );
  });
});
