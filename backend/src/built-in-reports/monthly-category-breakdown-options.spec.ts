import {
  addWindowColumns,
  windowMonths,
} from "./monthly-category-breakdown-options";

describe("windowMonths", () => {
  it("lists every month from the start's to the end's, across a year", () => {
    expect(windowMonths("2025-11-15", "2026-02-03")).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
    ]);
  });

  it("is one month for a window inside a month, and none for an end before the start", () => {
    expect(windowMonths("2026-03-01", "2026-03-31")).toEqual(["2026-03"]);
    expect(windowMonths("2026-03-01", "2026-02-28")).toEqual([]);
  });
});

describe("addWindowColumns", () => {
  const month = (m: string) => m;
  const year = (m: string) => m.slice(0, 4);

  it("adds every column of the window to the ones the rows put in", () => {
    const columns = new Set(["2026-02"]);
    addWindowColumns(columns, new Set(), "2026-01-01", "2026-03-31", month);
    expect([...columns].sort()).toEqual(["2026-01", "2026-02", "2026-03"]);
  });

  it("leaves out a column that lost a row to a missing rate, unless a row put it in", () => {
    const columns = new Set(["2026-03"]);
    addWindowColumns(
      columns,
      new Set(["2026-02", "2026-03"]),
      "2026-01-01",
      "2026-03-31",
      month,
    );
    expect([...columns].sort()).toEqual(["2026-01", "2026-03"]);
  });

  it("folds the window into years for a yearly table", () => {
    const columns = new Set<string>();
    addWindowColumns(columns, new Set(), "2024-07-01", "2025-03-31", year);
    expect([...columns].sort()).toEqual(["2024", "2025"]);
  });
});
