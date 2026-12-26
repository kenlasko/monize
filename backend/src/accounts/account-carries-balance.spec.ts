import {
  accountCarriesBalance,
  accountCarriesBalanceSql,
} from "./account-carries-balance";

describe("accountCarriesBalance", () => {
  it.each([
    [false, 0, true],
    [false, 125.5, true],
    [true, 250, true],
    [true, -42.1, true],
    [true, 0, false],
  ])(
    "isClosed=%s currentBalance=%s -> %s",
    (isClosed, currentBalance, expected) => {
      expect(accountCarriesBalance({ isClosed, currentBalance })).toBe(
        expected,
      );
    },
  );

  it("reads a NUMERIC column delivered as a string", () => {
    expect(
      accountCarriesBalance({
        isClosed: true,
        currentBalance: "0.00000000" as unknown as number,
      }),
    ).toBe(false);
    expect(
      accountCarriesBalance({
        isClosed: true,
        currentBalance: "-0.0100" as unknown as number,
      }),
    ).toBe(true);
  });
});

describe("accountCarriesBalanceSql", () => {
  // Issue #3299: a brokerage's current_balance is always 0, so one closed
  // still holding securities counts by its holdings.
  it("qualifies every column with the alias, holdings included", () => {
    expect(accountCarriesBalanceSql("a")).toBe(
      "(a.is_closed = false OR a.current_balance <> 0 OR EXISTS (SELECT 1 " +
        "FROM holdings held WHERE held.account_id = a.id AND " +
        "ABS(held.quantity) >= 0.0001))",
    );
  });

  it("names the table without an alias, so the subquery's id is the account's", () => {
    expect(accountCarriesBalanceSql()).toContain(
      "held.account_id = accounts.id",
    );
  });
});
