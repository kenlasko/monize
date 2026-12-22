import { EntityManager } from "typeorm";
import { clearPricesAfterEdit } from "./price-edit-repair.util";
import { PricedSecurity } from "./price-currency.util";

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
      "user-1",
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
        clearedAccountIds: [],
        cleared: { from: null },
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
      clearedAccountIds: [],
      cleared: null,
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("does nothing for an edit that changes no conversion", async () => {
    const same = coin("BTC-USD", "ZAR");
    await expect(clear(same, { ...same })).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
});
