import { EntityManager } from "typeorm";
import {
  datedOffsetBalance,
  datedOffsetBalances,
  interestBearingDebt,
} from "./dated-offset-balance.util";
import { OFFSET_BALANCES_AS_OF_DATES_SQL } from "../common/ledger-balance.sql";
import { OFFSET_ACCOUNT_TYPES } from "./loan-offset-account";

describe("interestBearingDebt", () => {
  it("is the debt less the offset", () => {
    expect(interestBearingDebt(200000, 50000)).toBe(150000);
  });

  it("is never below zero when the offset exceeds the debt", () => {
    expect(interestBearingDebt(10000, 25000)).toBe(0);
  });

  it("ignores a negative offset rather than adding interest", () => {
    expect(interestBearingDebt(10000, -500)).toBe(10000);
  });
});

describe("datedOffsetBalances", () => {
  const loan = { id: "loan-1", userId: "user-1" };
  const managerReturning = (rows: unknown[]) =>
    ({
      query: jest.fn().mockResolvedValue(rows),
    }) as unknown as EntityManager & { query: jest.Mock };

  it("answers 0 for every date no offset account covers", async () => {
    const m = managerReturning([
      { as_of: "2024-02-01", offset_balance: "50000.0000" },
    ]);
    const offsets = await datedOffsetBalances(m, loan, [
      "2024-02-01",
      "2024-03-01",
    ]);
    expect(offsets.get("2024-02-01")).toBe(50000);
    expect(offsets.get("2024-03-01")).toBe(0);
    expect(m.query).toHaveBeenCalledWith(OFFSET_BALANCES_AS_OF_DATES_SQL, [
      "loan-1",
      "user-1",
      ["2024-02-01", "2024-03-01"],
    ]);
  });

  it("reads nothing for no dates", async () => {
    const m = managerReturning([]);
    expect((await datedOffsetBalances(m, loan, [])).size).toBe(0);
    expect(m.query).not.toHaveBeenCalled();
  });

  it("reads one date as 0 for a loan with no offset account", async () => {
    expect(
      await datedOffsetBalance(managerReturning([]), loan, "2024-02-01"),
    ).toBe(0);
  });
});

describe("OFFSET_BALANCES_AS_OF_DATES_SQL", () => {
  it("filters on exactly the account types a link may be made from", () => {
    const listed = /a\.account_type IN \(([^)]*)\)/.exec(
      OFFSET_BALANCES_AS_OF_DATES_SQL,
    );
    expect(listed).not.toBeNull();
    const types = listed![1]
      .split(",")
      .map((t) => t.trim().replace(/'/g, ""))
      .sort();
    expect(types).toEqual([...OFFSET_ACCOUNT_TYPES].sort());
  });

  it("floors each account at zero before summing, so an overdrawn account adds no interest", () => {
    expect(OFFSET_BALANCES_AS_OF_DATES_SQL).toContain(
      "SUM(GREATEST(per.balance, 0))",
    );
  });

  it("counts only accounts in the loan's currency and owned by its owner", () => {
    expect(OFFSET_BALANCES_AS_OF_DATES_SQL).toContain(
      "a.currency_code = loan.currency_code",
    );
    expect(OFFSET_BALANCES_AS_OF_DATES_SQL).toContain("loan.user_id = $2");
  });
});
