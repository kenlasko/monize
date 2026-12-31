import { EntityManager } from "typeorm";
import {
  keptPriceCurrency,
  recordTradePriceCurrency,
  tradePriceInSecurityCurrencySql,
} from "./trade-price-currency.util";

describe("tradePriceInSecurityCurrencySql", () => {
  it("reads the row's own rate, then its settlement currency against the security's", () => {
    const sql = tradePriceInSecurityCurrencySql("it");

    expect(sql).toContain("it.exchange_rate > 0 AND it.exchange_rate <> 1");
    expect(sql).toContain("tpc_sec.id = it.security_id");
    expect(sql).toContain("tpc_cash.id = it.transaction_id");
    expect(sql).toContain("tpc_split.id = it.transaction_split_id");
    expect(sql).toContain("tpc_fund.id = it.funding_account_id");
    expect(sql).toContain("tpc_linked.id = tpc_own.linked_account_id");
    expect(sql).toContain("tpc_own.id = it.account_id");
  });

  it.each(["it; DROP TABLE x", "1it", "It", ""])(
    "refuses %p as an alias",
    (alias) => {
      expect(() => tradePriceInSecurityCurrencySql(alias)).toThrow(
        "Invalid SQL alias",
      );
    },
  );
});

describe("recordTradePriceCurrency", () => {
  const query = jest.fn().mockResolvedValue([]);
  const m = { query } as unknown as EntityManager;
  beforeEach(() => query.mockClear());

  it("records the old currency on rated trades that have none recorded", async () => {
    await recordTradePriceCurrency(
      m,
      "user-1",
      "sec-1",
      { currencyCode: "USD" },
      { currencyCode: "CAD" },
    );
    const [sql, params] = query.mock.calls.find(([text]) =>
      text.startsWith("UPDATE investment_transactions"),
    )!;
    expect(sql).toContain("exchange_rate <> 1");
    expect(sql).toContain("recorded_price_currency IS NULL");
    expect(params).toEqual(["sec-1", "USD", "user-1"]);
  });

  it("writes nothing when the currency stays", async () => {
    await recordTradePriceCurrency(
      m,
      "user-1",
      "sec-1",
      { currencyCode: "USD" },
      { currencyCode: "USD" },
    );
    expect(query).not.toHaveBeenCalled();
  });
});

describe("keptPriceCurrency", () => {
  const stored = {
    securityId: "sec-1",
    price: "100.0000000000",
    exchangeRate: "1.3700000000",
    recordedPriceCurrency: "USD",
  };
  const same = { securityId: "sec-1", price: 100, statedRate: 1.37 };

  it.each([
    ["every field resent unchanged", same, "USD"],
    ["no rate stated", { ...same, statedRate: undefined }, "USD"],
    ["another price", { ...same, price: 90 }, null],
    ["the price removed", { ...same, price: null }, null],
    ["another rate stated", { ...same, statedRate: 1.5 }, null],
    ["another security", { ...same, securityId: "sec-2" }, null],
  ])("%s", (_name, next, kept) => {
    expect(keptPriceCurrency(stored, next)).toBe(kept);
  });
});
