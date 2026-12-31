import { EntityManager } from "typeorm";
import { TRANSACTION_SOURCES } from "./latest-price.util";
import { clearPricesAfterEdit } from "./price-edit-repair.util";
import { PricedSecurity } from "./price-currency.util";
import { FETCHED_PRICE_SOURCES } from "./provider-price-source.util";

const coin = (symbol: string, currencyCode: string): PricedSecurity => ({
  symbol,
  securityType: "CRYPTO",
  currencyCode,
  quoteProvider: null,
});

describe("clearPricesAfterEdit", () => {
  const query = jest.fn();
  const clear = (before: PricedSecurity, after: PricedSecurity) =>
    clearPricesAfterEdit(
      { query } as unknown as EntityManager,
      "sec-1",
      before,
      after,
    );

  beforeEach(() => query.mockReset().mockResolvedValue([]));

  it.each([
    ["starts", coin("BTC-USD", "USD"), coin("BTC-USD", "ZAR")],
    ["stops", coin("BTC-USD", "ZAR"), coin("BTC-USD", "USD")],
  ])(
    "deletes the provider's prices when a currency edit %s a conversion",
    async (_name, before, after) => {
      await expect(clear(before, after)).resolves.toEqual({
        securityId: "sec-1",
        cleared: { from: null, currencyChanged: true },
      });
      const [sql, [id, deleted]] = query.mock.calls[0];
      expect(sql).toContain("DELETE FROM security_prices");
      expect(id).toBe("sec-1");
      expect(deleted).toEqual(
        expect.arrayContaining(["yahoo_finance", "yahoo_finance_fx"]),
      );
      for (const kept of ["manual", "bond_engine", "buy", "mny_import"]) {
        expect(deleted).not.toContain(kept);
      }
    },
  );

  it("keeps prices that stay in the security's currency, and asks for new ones", async () => {
    await expect(
      clear(coin("BTC-EUR", "ZAR"), coin("BTC-USD", "ZAR")),
    ).resolves.toEqual({
      securityId: "sec-1",
      cleared: null,
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("deletes another coin's prices, and keeps the trades'", async () => {
    query.mockResolvedValue([{ from: "2020-01-02" }]);
    await expect(
      clear(coin("BTC-USD", "ZAR"), coin("ETH-USD", "ZAR")),
    ).resolves.toEqual({
      securityId: "sec-1",
      cleared: { from: "2020-01-02", currencyChanged: false },
    });
    expect(query.mock.calls[0][1][2]).toEqual([]);
  });

  describe("a type change to or from GIC (INV-GIC-003)", () => {
    const of = (securityType: string | null): PricedSecurity => ({
      symbol: "SAMPLE-1",
      securityType,
      currencyCode: "CAD",
    });

    it.each(["OTHER", "ETF", null])(
      "deletes only the fetched prices when %s becomes a GIC",
      async (type) => {
        query.mockResolvedValue([{ from: "2025-01-02" }]);
        await expect(clear(of(type), of("GIC"))).resolves.toEqual({
          securityId: "sec-1",
          cleared: { from: "2025-01-02", currencyChanged: false },
        });
        const [, [, fetched, trades]] = query.mock.calls[0];
        expect(fetched).toEqual(FETCHED_PRICE_SOURCES);
        expect(trades).toEqual([]);
      },
    );

    it.each([
      ["to", "ETF", "GIC"],
      ["from", "GIC", "ETF"],
    ])(
      "deletes the trades' prices too when a change %s GIC changes the currency",
      async (_name, was, now) => {
        await expect(
          clear({ ...of(was), currencyCode: "USD" }, of(now)),
        ).resolves.toEqual({
          securityId: "sec-1",
          cleared: { from: null, currencyChanged: true },
        });
        const [, [, fetched, trades]] = query.mock.calls[0];
        expect(fetched).toEqual(FETCHED_PRICE_SOURCES);
        expect(trades).toEqual(TRANSACTION_SOURCES);
      },
    );

    it("deletes nothing and asks for prices when a GIC becomes another type", async () => {
      await expect(clear(of("GIC"), of("ETF"))).resolves.toEqual({
        securityId: "sec-1",
        cleared: null,
      });
      expect(query).not.toHaveBeenCalled();
    });

    it("does nothing for a GIC that stays one", async () => {
      await expect(
        clear(of("GIC"), { ...of("GIC"), symbol: "SAMPLE-2" }),
      ).resolves.toBeNull();
      expect(query).not.toHaveBeenCalled();
    });
  });

  it("does nothing for an edit that changes no conversion", async () => {
    const same = coin("BTC-USD", "ZAR");
    await expect(clear(same, { ...same })).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
});
