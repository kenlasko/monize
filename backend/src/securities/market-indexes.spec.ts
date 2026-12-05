import { readFileSync } from "fs";
import { join } from "path";
import {
  MARKET_INDEXES,
  MARKET_INDEX_CODES,
  catalogExchangesAreCanonical,
  marketIndexByCode,
} from "./market-indexes";
import { SECURITY_EXCHANGES } from "./security-enums";

/**
 * The catalog is a constant, so these are the invariants a constant can break:
 * a duplicate key that makes one index shadow another, an exchange code that no
 * longer exists, or a currency the seeder never inserts (which would make the
 * index's own currency label unresolvable).
 */
describe("market index catalog", () => {
  it("is not empty and covers every region", () => {
    expect(MARKET_INDEXES.length).toBeGreaterThan(0);
    expect(new Set(MARKET_INDEXES.map((index) => index.region))).toEqual(
      new Set([
        "NORTH_AMERICA",
        "EUROPE",
        "ASIA_PACIFIC",
        "AFRICA_MIDDLE_EAST",
        "LATIN_AMERICA",
      ]),
    );
  });

  it("has a unique code per index", () => {
    expect(new Set(MARKET_INDEX_CODES).size).toBe(MARKET_INDEXES.length);
  });

  it("has a unique provider symbol per index", () => {
    const symbols = MARKET_INDEXES.map((index) => index.yahooSymbol);
    expect(new Set(symbols).size).toBe(MARKET_INDEXES.length);
  });

  it("keeps every code within the stored column width", () => {
    // market_index_prices.index_code is VARCHAR(32); a longer code would be
    // rejected by the database on the first write rather than here.
    for (const code of MARKET_INDEX_CODES) {
      expect(code.length).toBeLessThanOrEqual(32);
      expect(code).toMatch(/^[A-Z0-9_]+$/);
    }
  });

  it("names only canonical exchanges", () => {
    expect(catalogExchangesAreCanonical()).toBe(true);
    const canonical = new Set<string>(SECURITY_EXCHANGES);
    for (const index of MARKET_INDEXES) {
      for (const exchange of index.exchanges) {
        expect(canonical.has(exchange)).toBe(true);
      }
    }
  });

  /**
   * A currency the seeder does not insert would leave the index's quoted
   * currency unresolvable in the UI, and would break a later change that joins
   * on `currencies.code`.
   */
  it("quotes every index in a seeded currency", () => {
    const seeder = readFileSync(
      join(__dirname, "..", "database", "seed.service.ts"),
      "utf8",
    );
    for (const index of MARKET_INDEXES) {
      expect(seeder).toContain(`code: "${index.currencyCode}"`);
    }
  });

  it("gives every supported exchange at least one benchmark", () => {
    const covered = new Set(
      MARKET_INDEXES.flatMap((index) => [...index.exchanges]),
    );
    // The exchanges deliberately left without one, so adding an exchange is a
    // decision about its benchmark rather than a silent omission. CRYPTO has
    // none: the catalog is equity indexes, and a coin is benchmarked against
    // whichever of them the reader picks, as any other holding can be. PRA and
    // BUD have no index symbol on Yahoo, and WSE's (WIG20.WA) answers only its
    // latest bar. QSE has
    // no index symbol on Yahoo; TADAWUL (^TASI.SR), DFM (DFMGI.AE) and CAI
    // (^CASE30) have one that answers only its latest bar, with no daily
    // history to draw.
    // Also left out, for want of daily history: SET, HOSE: ^SET.BK and
    // ^VNINDEX.VN answer only their latest bar. TWO has no index symbol.
    // Also left out, for want of daily history: BUE, SGO: ^MERV and
    // SPIPSA.SN answer one stale bar.
    const withoutBenchmark = SECURITY_EXCHANGES.filter(
      (exchange) => !covered.has(exchange),
    );
    expect(withoutBenchmark).toEqual([
      "BUE",
      "SGO",
      "WSE",
      "PRA",
      "BUD",
      "SET",
      "TWO",
      "HOSE",
      "TADAWUL",
      "QSE",
      "DFM",
      "CAI",
      "CRYPTO",
    ]);
  });

  it.each([
    ["SMI", "^SSMI", "CHF", "SIX"],
    ["IBEX_35", "^IBEX", "EUR", "BME"],
    ["BEL_20", "^BFX", "EUR", "BRU"],
    ["PSI", "PSI20.LS", "EUR", "LIS"],
    ["ISEQ_ALL_SHARE", "^ISEQ", "EUR", "DUB"],
    ["OSEBX", "OSEBX.OL", "NOK", "OSL"],
    ["OMXC25", "^OMXC25", "DKK", "CPH"],
    ["OMXH25", "^OMXH25", "EUR", "HEL"],
    ["ATX", "^ATX", "EUR", "VIE"],
    ["BIST_100", "XU100.IS", "TRY", "IST"],
    ["ATHENS_GENERAL", "GD.AT", "EUR", "ATH"],
  ])(
    "offers %s as a European benchmark",
    (code, symbol, currency, exchange) => {
      expect(marketIndexByCode(code)).toMatchObject({
        yahooSymbol: symbol,
        currencyCode: currency,
        region: "EUROPE",
        exchanges: [exchange],
      });
    },
  );

  it.each([
    ["NZX_50", "^NZ50", "NZD", "NZX"],
    ["JAKARTA_COMPOSITE", "^JKSE", "IDR", "IDX"],
    ["KLCI", "^KLSE", "MYR", "KLS"],
    ["KOSDAQ_COMPOSITE", "^KQ11", "KRW", "KOSDAQ"],
  ])("offers %s under ASIA_PACIFIC", (code, symbol, currency, exchange) => {
    expect(marketIndexByCode(code)).toMatchObject({
      yahooSymbol: symbol,
      currencyCode: currency,
      region: "ASIA_PACIFIC",
      exchanges: [exchange],
    });
  });

  it.each([
    ["IBOVESPA", "^BVSP", "BRL", "BVMF"],
    ["IPC_MEXICO", "^MXX", "MXN", "BMV"],
  ])("offers %s under LATIN_AMERICA", (code, symbol, currency, exchange) => {
    expect(marketIndexByCode(code)).toMatchObject({
      yahooSymbol: symbol,
      currencyCode: currency,
      region: "LATIN_AMERICA",
      exchanges: [exchange],
    });
  });

  it("resolves a code and refuses one it does not know", () => {
    expect(marketIndexByCode("SP500")?.yahooSymbol).toBe("^GSPC");
    expect(marketIndexByCode("NOT_AN_INDEX")).toBeUndefined();
    // Codes are the DTO's allowed values, so a lookup must not be case-loose:
    // accepting "sp500" here would let a request past validation that no stored
    // row could ever match.
    expect(marketIndexByCode("sp500")).toBeUndefined();
  });
});
