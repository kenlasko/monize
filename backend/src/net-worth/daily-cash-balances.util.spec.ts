import { carryDailyCashBalances } from "./daily-cash-balances.util";

describe("carryDailyCashBalances", () => {
  const dates = ["2025-03-01", "2025-03-02", "2025-03-03", "2025-03-04"];

  it("carries a balance forward until the ledger moves again", () => {
    const balances = carryDailyCashBalances(
      [
        { account_id: "a", date: "2025-03-01", balance: "100.25" },
        { account_id: "a", date: "2025-03-03", balance: "-40" },
      ],
      dates,
    );

    expect([...balances.get("a")!]).toEqual([
      ["2025-03-01", 100.25],
      ["2025-03-02", 100.25],
      ["2025-03-03", -40],
      ["2025-03-04", -40],
    ]);
  });

  it("reads a sampled day from the last change before it", () => {
    const balances = carryDailyCashBalances(
      [
        { account_id: "a", date: "2025-03-01", balance: "1" },
        { account_id: "a", date: "2025-03-02", balance: "2" },
        { account_id: "a", date: "2025-03-03", balance: "3" },
      ],
      ["2025-03-01", "2025-03-31"],
    );

    expect([...balances.get("a")!]).toEqual([
      ["2025-03-01", 1],
      ["2025-03-31", 3],
    ]);
  });

  it("keeps two accounts' interleaved rows apart", () => {
    const balances = carryDailyCashBalances(
      [
        { account_id: "a", date: "2025-03-01", balance: "1" },
        { account_id: "b", date: "2025-03-01", balance: "0" },
        { account_id: "b", date: "2025-03-02", balance: "2" },
      ],
      dates,
    );

    expect(balances.get("a")!.get("2025-03-04")).toBe(1);
    expect(balances.get("b")!.get("2025-03-01")).toBe(0);
    expect(balances.get("b")!.get("2025-03-04")).toBe(2);
  });

  // #1389: an unknown balance is never a zero, and is never carried backward.
  it("leaves a day before the first row, and an account with none, unknown", () => {
    const balances = carryDailyCashBalances(
      [{ account_id: "a", date: "2025-03-03", balance: "5" }],
      dates,
    );

    expect(balances.get("a")!.has("2025-03-02")).toBe(false);
    expect(balances.get("a")!.get("2025-03-03")).toBe(5);
    expect(balances.has("b")).toBe(false);
  });
});
