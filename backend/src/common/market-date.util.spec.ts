import { marketDateFor } from "./market-date.util";

describe("marketDateFor", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-06-15T12:00:00Z") });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ["a past date as it is", "2025-12-31", "2025-12-31"],
    ["today as it is", "2026-06-15", "2026-06-15"],
    ["a future date as today", "2027-12-31", "2026-06-15"],
  ])("reads %s", (_name, asOf, expected) => {
    expect(marketDateFor(asOf)).toBe(expected);
  });
});
