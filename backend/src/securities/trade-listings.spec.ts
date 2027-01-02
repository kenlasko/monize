import {
  isExactTradeSymbol,
  spellsTickerDifferently,
  tradeSymbolMatchSql,
  tradeTickerKey,
} from "./trade-listings";

// What the SQL answers is run against a real PostgreSQL in
// test/integration/trade-ticker-spelling.integration.spec.ts.
describe("trade listings", () => {
  it.each(["ETHX-B", "ETHX_B", "ETHX:B", "ETHX.B", " ethx.b "])(
    "reads %s as the same ticker",
    (ticker) => {
      expect(tradeTickerKey(ticker)).toBe("ethx-b");
      expect(isExactTradeSymbol(ticker, "ETHX-B")).toBe(true);
    },
  );

  it("swaps every separator and drops none", () => {
    expect(tradeTickerKey("ABC.PR_A")).toBe("abc-pr-a");
    expect(isExactTradeSymbol("ETHXB", "ETHX-B")).toBe(false);
    expect(isExactTradeSymbol("ETHX.B", "ETHX-B.TO")).toBe(false);
  });

  it("compares the symbol with its separators swapped, and its ending only after a real dot", () => {
    expect(tradeSymbolMatchSql("s.symbol", "$6").replace(/\s+/g, " ")).toBe(
      "(LEFT(TRANSLATE(LOWER(s.symbol), '_:.', '---'), LENGTH(CAST($6 AS text))) = CAST($6 AS text)" +
        " AND SUBSTR(s.symbol, LENGTH(CAST($6 AS text)) + 1, 1) IN ('', '.'))",
    );
  });

  it.each([
    ["two separators", "ETHX.B", ["ETHX-B", "ETHX.B"], true],
    [
      "a separator the email did not use",
      "ETHX:B",
      ["ETHX-B", "ETHX_B.TO"],
      true,
    ],
    [
      "one spelling on two exchanges",
      "ETHX.B",
      ["ETHX-B.TO", "ETHX-B.NE"],
      false,
    ],
    ["one spelling in two cases", "XCNS", ["XCNS", "xcns.TO"], false],
  ])("tells %s apart or not", (_name, ticker, symbols, expected) => {
    expect(
      spellsTickerDifferently(
        ticker,
        symbols.map((symbol) => ({ symbol })),
      ),
    ).toBe(expected);
  });
});
