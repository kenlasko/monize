import { candidateWindow } from "./shared-link-candidates";

describe("candidateWindow", () => {
  const date = "2026-03-10";
  const around = { startDate: "2026-01-09", endDate: "2026-05-09" };

  it("starts at 60 days either side and keeps the bounds it is given", () => {
    expect(candidateWindow(date, {})).toEqual(around);
    expect(candidateWindow(date, { startDate: "2026-03-01" })).toEqual({
      ...around,
      startDate: "2026-03-01",
    });
    const both = { startDate: "2025-01-01", endDate: "2025-02-01" };
    expect(candidateWindow(date, both)).toEqual(both);
  });

  it("opens the other side from a single bound beyond the default window", () => {
    expect(candidateWindow(date, { startDate: "2026-06-01" })).toEqual({
      startDate: "2026-06-01",
      endDate: "2026-07-31",
    });
    expect(candidateWindow(date, { endDate: "2025-12-31" })).toEqual({
      startDate: "2025-11-01",
      endDate: "2025-12-31",
    });
  });
});
