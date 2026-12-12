import { currentTaxYear, taxYearRange } from "./tax-year";
import { percentOf } from "./tax-summary-sections";

describe("taxYearRange (category-tax-groups section 4)", () => {
  it.each([
    [2025, 1, 1, "2025", "2025-01-01", "2025-12-31"],
    [2025, 4, 6, "2025-2026", "2025-04-06", "2026-04-05"],
    [2025, 7, 1, "2025-2026", "2025-07-01", "2026-06-30"],
    // The day is clamped to the month's length on each end's own year.
    [2025, 4, 31, "2025-2026", "2025-04-30", "2026-04-29"],
    [2024, 2, 29, "2024-2025", "2024-02-29", "2025-02-27"],
    [2023, 2, 29, "2023-2024", "2023-02-28", "2024-02-28"],
    // Only a year starting on 1 January is labelled by its year alone.
    [2024, 1, 31, "2024-2025", "2024-01-31", "2025-01-30"],
  ])(
    "year %i starting %i/%i is %s, %s to %s",
    (year, month, day, label, startDate, endDate) => {
      expect(taxYearRange(year, month, day)).toEqual({
        year,
        label,
        startDate,
        endDate,
      });
    },
  );

  it.each([
    [undefined, undefined],
    [null, null],
    [0, 0],
    [13, 32],
  ])("reads month %p, day %p as 1 January", (month, day) => {
    expect(taxYearRange(2025, month, day)).toMatchObject({
      label: "2025",
      startDate: "2025-01-01",
      endDate: "2025-12-31",
    });
  });
});

describe("percentOf", () => {
  it.each([
    [-1200, 50, -600],
    [-0.01, 50, -0.005],
    [-33.33, 33.33, -11.108889],
    [12345678.12345678, 12.5, 1543209.7654320975],
    [-100, 100, -100],
  ])("%p at %p%% is %p, exactly", (amount, percentage, expected) => {
    expect(percentOf(amount, percentage)).toBe(expected);
  });
});

describe("currentTaxYear", () => {
  it.each([
    ["2026-12-12", undefined, undefined, 2026],
    ["2026-01-01", 1, 1, 2026],
    ["2026-04-05", 4, 6, 2025],
    ["2026-04-06", 4, 6, 2026],
    // The start day is clamped to the month, as taxYearRange clamps it.
    ["2026-04-30", 4, 31, 2026],
    ["2026-04-29", 4, 31, 2025],
  ])(
    "%s, a year starting %s/%s, is in tax year %i",
    (today, month, day, expected) => {
      expect(currentTaxYear(today, month, day)).toBe(expected);
    },
  );
});
