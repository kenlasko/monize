import {
  superannuationYear,
  superannuationYearOf,
} from "./superannuation-year";

describe("superannuation years run 1 July to 30 June", () => {
  it("names a year by the year it ends in", () => {
    expect(superannuationYear(2027)).toEqual({
      financialYear: 2027,
      startDate: "2026-07-01",
      endDate: "2027-06-30",
    });
  });

  it.each([
    ["2026-06-30", 2026],
    ["2026-07-01", 2027],
    ["2026-12-06", 2027],
    ["2027-01-01", 2027],
    ["2027-06-30", 2027],
    ["2027-07-01", 2028],
  ])("puts %s in the year ending %i", (ymd, year) => {
    expect(superannuationYearOf(ymd)).toBe(year);
  });
});
