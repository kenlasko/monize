import { EntityManager } from "typeorm";
import {
  entersNewPrice,
  isRecordedPrice,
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

  it("records the old currency on the trades priced in it that have none recorded", async () => {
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

describe("isRecordedPrice", () => {
  const stored = { securityId: "sec-1", price: "100.0000000000" };

  it.each([
    ["the price resent", { securityId: "sec-1", price: 100 }, true],
    ["another price", { securityId: "sec-1", price: 90 }, false],
    ["no price", { securityId: "sec-1", price: null }, false],
    ["another security", { securityId: "sec-2", price: 100 }, false],
  ])("%s", (_name, next, same) => {
    expect(isRecordedPrice(stored, next)).toBe(same);
  });
});

describe("entersNewPrice", () => {
  const none = {
    priceChanged: false,
    totalChanged: false,
    quantityChanged: false,
    commissionChanged: false,
  };

  it.each([
    ["nothing", {}, false],
    ["the price", { priceChanged: true }, true],
    ["the total alone", { totalChanged: true }, true],
    ["the quantity", { quantityChanged: true }, false],
    [
      "the quantity and its total",
      { quantityChanged: true, totalChanged: true },
      false,
    ],
    [
      "the commission and its total",
      { commissionChanged: true, totalChanged: true },
      false,
    ],
  ])("after a change of %s", (_name, change, entered) => {
    expect(entersNewPrice({ ...none, ...change })).toBe(entered);
  });
});
