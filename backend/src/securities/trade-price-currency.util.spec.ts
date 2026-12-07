import { tradePriceInSecurityCurrencySql } from "./trade-price-currency.util";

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
