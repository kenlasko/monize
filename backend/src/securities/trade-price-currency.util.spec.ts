import { EntityManager } from "typeorm";
import { resolveEditedInvestmentAmounts } from "./investment-amount.util";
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
  const edit = (
    stated: { quantity?: number; price?: number; totalAmount?: number },
    commission = 0,
    currency = "USD",
    price = 100,
  ) => {
    const prior = {
      action: "BUY",
      quantity: 2,
      price,
      commission: 0,
      totalAmount: 2 * price,
    };
    const next = {
      action: "BUY",
      quantity: stated.quantity ?? prior.quantity,
      price: stated.price ?? price,
      commission,
    };
    return entersNewPrice(
      resolveEditedInvestmentAmounts({ prior, next, stated }),
      { ...next, price, currency },
    );
  };

  it.each([
    [
      "nothing, every field resent",
      { quantity: 2, price: 100, totalAmount: 200 },
    ],
    ["the quantity", { quantity: 3 }],
    [
      "the quantity, and a total the price comes to",
      { quantity: 3, totalAmount: 300 },
    ],
    [
      "the quantity, and a total a cent off",
      { quantity: 3, totalAmount: 300.01 },
    ],
  ])("keeps the currency after a change of %s", (_name, stated) => {
    expect(edit(stated)).toBe(false);
  });

  it.each([
    ["the price", { price: 90 }],
    ["the total alone", { totalAmount: 210 }],
    [
      "the quantity, and a total at another price",
      { quantity: 3, totalAmount: 270 },
    ],
    [
      "the quantity, and a total two cents off",
      { quantity: 3, totalAmount: 300.02 },
    ],
  ])("enters a new price with %s", (_name, stated) => {
    expect(edit(stated)).toBe(true);
  });

  it("weighs a new commission the same way", () => {
    expect(edit({ totalAmount: 205 }, 5)).toBe(false);
    expect(edit({ totalAmount: 215 }, 5)).toBe(true);
  });

  it("allows a whole unit in a currency without minor units", () => {
    // 7 x 33.35 = 233.45, stated as 233 yen.
    const stated = { quantity: 7, totalAmount: 233 };
    expect(edit(stated, 0, "JPY", 33.35)).toBe(false);
    expect(edit(stated, 0, "USD", 33.35)).toBe(true);
  });
});
