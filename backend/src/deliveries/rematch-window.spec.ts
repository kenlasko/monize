import { rematchWindows } from "./rematch-window";

const at = (iso: string) => new Date(iso);

describe("rematchWindows", () => {
  it("spans the email days whose candidate window holds the date: 3 days before to 120 after", () => {
    expect(rematchWindows(["2026-06-10"])).toEqual([
      { from: at("2026-06-07T00:00:00Z"), to: at("2026-10-09T00:00:00Z") },
    ]);
  });

  it("merges overlapping windows and keeps distant ones apart, in date order", () => {
    expect(rematchWindows(["2026-03-01", "2025-01-01", "2026-01-15"])).toEqual([
      { from: at("2024-12-29T00:00:00Z"), to: at("2025-05-02T00:00:00Z") },
      { from: at("2026-01-12T00:00:00Z"), to: at("2026-06-30T00:00:00Z") },
    ]);
  });

  it("reads a timestamp by its calendar day and ignores what is not a date", () => {
    expect(rematchWindows(["2026-06-10T15:00:00Z", "2026-06-10", "x"])).toEqual(
      [{ from: at("2026-06-07T00:00:00Z"), to: at("2026-10-09T00:00:00Z") }],
    );
  });

  it("is empty for no dates", () => {
    expect(rematchWindows([])).toEqual([]);
  });
});
