import {
  coinChanged,
  conversionChanged,
  convertedPriceSource,
  currencyChanged,
  decidePriceCurrency,
  priceConversionOf,
} from "./price-currency.util";

const security = (
  securityType: string,
  symbol: string,
  currencyCode: string,
  quoteProvider: string | null = null,
) => ({ securityType, symbol, currencyCode, quoteProvider });

const USD_TO_ZAR = { from: "USD", to: "ZAR" };

/** `docs/specs/crypto-price-conversion.md` section 4, row by row. */
describe("decidePriceCurrency", () => {
  it.each([
    ["CRYPTO", "BTC-USD", "USD", "USD", { action: "store" }],
    [
      "CRYPTO",
      "BTC-USD",
      "USD",
      null,
      { action: "store", unverified: "provider-silent" },
    ],
    [
      "CRYPTO",
      "BTC-USD",
      "ZAR",
      "USD",
      { action: "convert", conversion: USD_TO_ZAR },
    ],
    [
      "CRYPTO",
      "BTC-USD",
      "ZAR",
      null,
      { action: "refuse", configured: "ZAR", reported: null },
    ],
    [
      "CRYPTO",
      "BTC-USD",
      "ZAR",
      "EUR",
      { action: "refuse", configured: "ZAR", reported: "EUR" },
    ],
    [
      "CRYPTO",
      "BTC-USD",
      "ZAR",
      "ZAR",
      { action: "refuse", configured: "ZAR", reported: "ZAR" },
    ],
    [
      "CRYPTO",
      "BTC-USDT",
      "ZAR",
      "USD",
      { action: "refuse", configured: "ZAR", reported: "USD" },
    ],
    [
      "CRYPTO",
      "BTC",
      "ZAR",
      "USD",
      { action: "refuse", configured: "ZAR", reported: "USD" },
    ],
    [
      "ETF",
      "ABC-USD",
      "ZAR",
      "USD",
      { action: "refuse", configured: "ZAR", reported: "USD" },
    ],
  ])(
    "%s %s in %s, reported %s",
    (type, symbol, currency, reported, expected) => {
      expect(
        decidePriceCurrency(security(type, symbol, currency), reported),
      ).toEqual(expected);
    },
  );

  it("leaves a coin priced from a web page to the page's own currency", () => {
    const page = security("CRYPTO", "BTC-USD", "ZAR", "html_table");
    expect(priceConversionOf(page)).toBeNull();
    expect(decidePriceCurrency(page, "ZAR")).toEqual({ action: "store" });
  });
});

describe("conversionChanged", () => {
  const pair = security("CRYPTO", "BTC-USD", "ZAR");

  it.each([
    ["the symbol became a pair", security("CRYPTO", "BTC", "ZAR"), pair, true],
    ["the coin changed", security("CRYPTO", "ETH-USD", "ZAR"), pair, true],
    [
      "the pair's currency changed",
      security("CRYPTO", "BTC-EUR", "ZAR"),
      pair,
      true,
    ],
    [
      "the security's currency changed",
      security("CRYPTO", "BTC-USD", "CAD"),
      pair,
      true,
    ],
    ["it became a coin", security("OTHER", "BTC-USD", "ZAR"), pair, true],
    ["nothing it depends on changed", pair, { ...pair }, false],
    [
      "it is no longer converted",
      pair,
      security("CRYPTO", "BTC-USD", "USD"),
      true,
    ],
    [
      "neither side is converted",
      security("STOCK", "SAP", "EUR"),
      security("STOCK", "SAP", "USD"),
      false,
    ],
  ])("%s", (_name, before, after, expected) => {
    expect(conversionChanged(before, after)).toBe(expected);
  });
});

it.each([
  ["another security currency", "BTC-USD", "USD", true, false],
  ["another pair of the coin", "BTC-EUR", "ZAR", false, false],
  ["the bare coin", "BTC", "ZAR", false, false],
  ["another coin", "ETH-USD", "ZAR", false, true],
  ["another listing of the ticker", "BTC123-USD", "ZAR", false, true],
])("%s", (_name, symbol, currency, newCurrency, newCoin) => {
  const before = security("CRYPTO", "BTC-USD", "ZAR");
  const after = security("CRYPTO", symbol, currency);
  expect(currencyChanged(before, after)).toBe(newCurrency);
  expect(coinChanged(before, after)).toBe(newCoin);
});

it("names a converted price after its provider", () => {
  expect(convertedPriceSource("yahoo_finance")).toBe("yahoo_finance_fx");
});
