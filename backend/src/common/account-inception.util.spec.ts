import { accountExistedOn, FIRST_ACTIVITY_SQL } from "./account-inception.util";
import { LEDGER_MOVEMENT_PREDICATE } from "./ledger-balance.sql";

describe("accountExistedOn", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-06-15T12:00:00Z") });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const bank = { account_type: "SAVINGS", date_acquired: null };
  const asset = (date_acquired: string | null) => ({
    account_type: "ASSET",
    date_acquired,
  });

  it.each([
    [
      "the day before its first movement",
      bank,
      "2026-02-01",
      "2026-01-31",
      false,
    ],
    ["the day of its first movement", bank, "2026-02-01", "2026-02-01", true],
    ["any day, with no movement at all", bank, null, "2001-01-01", true],
    [
      "today, its first movement still to come",
      bank,
      "2026-09-01",
      "2026-06-15",
      true,
    ],
    [
      "yesterday, its first movement still to come",
      bank,
      "2026-09-01",
      "2026-06-14",
      false,
    ],
    [
      "an asset before it was acquired",
      asset("2024-05-01"),
      "2020-01-01",
      "2023-01-01",
      false,
    ],
    [
      "an asset once acquired",
      asset("2024-05-01"),
      "2025-01-01",
      "2024-05-01",
      true,
    ],
    [
      "an asset with no date, by its movements",
      asset(null),
      "2024-01-01",
      "2023-01-01",
      false,
    ],
  ])("reads %s", (_name, account, firstActivity, asOf, expected) => {
    expect(accountExistedOn(account, firstActivity, asOf)).toBe(expected);
  });

  it("dates the first movement by the ledger's own predicate", () => {
    expect(FIRST_ACTIVITY_SQL).toContain(LEDGER_MOVEMENT_PREDICATE);
  });
});
