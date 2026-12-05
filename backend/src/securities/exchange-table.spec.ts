import { EXCHANGE_TABLE } from "./exchange-table";
import { canonicalExchangeCode, countryForExchange } from "./security-enums";
import {
  CURRENCY_BY_EXCHANGE,
  EXCHANGE_BY_YAHOO_SUFFIX,
  EXCHANGE_TO_MSN,
  IMPORT_CURRENCY_BY_EXCHANGE,
  MSN_CANADIAN_EXCHANGES,
  YAHOO_LISTING_CURRENCY_BY_EXCHANGE,
  YAHOO_SUFFIX_BY_EXCHANGE,
  exchangeNames,
  importExchangeName,
  importExchangeNames,
  upperExchangeName,
} from "./exchange-maps";
import { EXCHANGE_TO_COUNTRY, SECURITY_EXCHANGES } from "./security-enums";

/**
 * The exchange table is the one place an exchange's provider facts live; every
 * provider, import and enum map is derived from it. These hold the rows to the
 * rules the derived maps rely on, so a new row that misses one fails here
 * instead of silently pricing the wrong listing.
 */

// Their listings carry no Yahoo suffix: a bare ticker is the US listing.
const US_VENUES = new Set(["NYSE", "NASDAQ", "AMEX", "ARCA", "BATS"]);
// A coin pair trades on no exchange.
const NO_EXCHANGE = new Set(["CRYPTO"]);

const listed = EXCHANGE_TABLE.filter((row) => !NO_EXCHANGE.has(row.code));

function duplicates(values: string[]): string[] {
  return values.filter((v, i) => values.indexOf(v) !== i);
}

describe("EXCHANGE_TABLE", () => {
  it("derives SECURITY_EXCHANGES in table order", () => {
    expect([...SECURITY_EXCHANGES]).toEqual(
      EXCHANGE_TABLE.map((row) => row.code),
    );
    expect(duplicates([...SECURITY_EXCHANGES])).toEqual([]);
  });

  it("derives EXCHANGE_TO_COUNTRY for every exchange but CRYPTO", () => {
    expect(Object.keys(EXCHANGE_TO_COUNTRY)).toEqual(
      listed.map((row) => row.code),
    );
    expect(EXCHANGE_TO_COUNTRY.CRYPTO).toBeUndefined();
  });

  it.each(
    SECURITY_EXCHANGES.filter(
      (code) => !US_VENUES.has(code) && !NO_EXCHANGE.has(code),
    ),
  )("gives the listed exchange %s a Yahoo suffix and a currency", (code) => {
    const row = EXCHANGE_TABLE.find((r) => r.code === code)!;
    expect(row.yahoo?.suffix).toMatch(/^\.[A-Z]+$/);
    expect(row.currency).toMatch(/^[A-Z]{3}$/);
    expect(row.country).toBeTruthy();
    expect(EXCHANGE_BY_YAHOO_SUFFIX[row.yahoo!.suffix]).toBe(code);
    expect(YAHOO_LISTING_CURRENCY_BY_EXCHANGE[code]).toBe(row.currency);
  });

  it("gives every US venue the empty suffix and USD, and only them", () => {
    for (const row of listed) {
      expect({ code: row.code, us: row.yahoo?.suffix === "" }).toEqual({
        code: row.code,
        us: US_VENUES.has(row.code),
      });
    }
    for (const code of US_VENUES) {
      const row = EXCHANGE_TABLE.find((r) => r.code === code)!;
      expect(row.currency).toBe("USD");
      expect(row.country).toBe("United States");
      expect(YAHOO_LISTING_CURRENCY_BY_EXCHANGE[code]).toBeUndefined();
    }
  });

  it("gives CRYPTO no country, currency, suffix or MIC", () => {
    const row = EXCHANGE_TABLE.find((r) => r.code === "CRYPTO")!;
    expect(row).toMatchObject({
      country: null,
      currency: null,
      yahoo: null,
      msnMic: null,
      aliases: [],
    });
  });

  it("gives each Yahoo suffix and each MSN MIC to one exchange", () => {
    const suffixes = listed
      .map((row) => row.yahoo?.suffix ?? "")
      .filter((s) => s !== "");
    expect(duplicates(suffixes)).toEqual([]);
    const mics = EXCHANGE_TABLE.flatMap((row) =>
      row.msnMic ? [row.msnMic] : [],
    );
    expect(duplicates(mics)).toEqual([]);
  });

  // A name two rows answer to would be decided by row order in one map and not
  // in another; BSE and NSE share tickers, so a shared name prices the wrong
  // listing.
  it.each([
    ["provider", exchangeNames, upperExchangeName],
    ["import", importExchangeNames, importExchangeName],
  ] as const)(
    "keeps every %s name to one exchange",
    (_label, namesOf, normalize) => {
      const names = EXCHANGE_TABLE.flatMap((row) =>
        namesOf(row).map(normalize),
      );
      expect(duplicates(names)).toEqual([]);
    },
  );

  it("answers every name of a row in each derived map", () => {
    for (const row of listed) {
      for (const name of exchangeNames(row)) {
        expect(YAHOO_SUFFIX_BY_EXCHANGE[upperExchangeName(name)]).toBe(
          row.yahoo!.suffix,
        );
        expect(CURRENCY_BY_EXCHANGE[upperExchangeName(name)]).toBe(
          row.currency,
        );
        if (row.msnMic) {
          expect(EXCHANGE_TO_MSN[upperExchangeName(name)]).toBe(row.msnMic);
        }
      }
    }
  });

  it("answers every import name of a row with its currency", () => {
    for (const row of listed) {
      for (const name of importExchangeNames(row)) {
        expect(IMPORT_CURRENCY_BY_EXCHANGE[importExchangeName(name)]).toBe(
          row.currency,
        );
      }
    }
  });

  // An alias is a provider's name for the exchange; an imported file's
  // currency mapping is overridden by the exchange's, so an ambiguous alias
  // (TSE is Toronto to Yahoo and Tokyo to many files) must not reach it.
  it("keys the import's currency map by codes and import codes only", () => {
    expect(Object.keys(IMPORT_CURRENCY_BY_EXCHANGE).sort()).toEqual(
      [
        ...EXCHANGE_TABLE.filter((row) => row.currency).flatMap((row) =>
          importExchangeNames(row).map(importExchangeName),
        ),
      ].sort(),
    );
    for (const alias of ["TSE", "TORONTO", "KSE", "HONGKONG", "LONDON"]) {
      expect(IMPORT_CURRENCY_BY_EXCHANGE[alias]).toBeUndefined();
    }
  });

  it("keeps an import code out of the provider maps", () => {
    for (const row of EXCHANGE_TABLE) {
      for (const code of row.importCodes) {
        if (row.aliases.includes(code)) continue;
        expect(YAHOO_SUFFIX_BY_EXCHANGE[code]).toBeUndefined();
        expect(EXCHANGE_TO_MSN[code]).toBeUndefined();
        expect(CURRENCY_BY_EXCHANGE[code]).toBeUndefined();
      }
    }
  });

  it("serves every name of a Canadian exchange from MSN's Canadian market", () => {
    for (const name of [
      "TSX",
      "TSE",
      "TORONTO",
      "TSX-V",
      "TSXV",
      "CSE",
      "NEO",
    ]) {
      expect(MSN_CANADIAN_EXCHANGES.has(name)).toBe(true);
    }
    expect(MSN_CANADIAN_EXCHANGES.has("NYSE")).toBe(false);
    expect(MSN_CANADIAN_EXCHANGES.has("TOKYO")).toBe(false);
  });

  it("puts each exchange's code first among the names for its MIC", () => {
    // mapMsnExchangeToMonize answers with the first key naming a MIC.
    for (const row of EXCHANGE_TABLE) {
      if (!row.msnMic) continue;
      const first = Object.entries(EXCHANGE_TO_MSN).find(
        ([, mic]) => mic === row.msnMic,
      );
      expect(first?.[0]).toBe(upperExchangeName(row.code));
    }
  });

  it("keeps the aliases stored securities already carry", () => {
    expect(YAHOO_SUFFIX_BY_EXCHANGE).toMatchObject({
      TSE: ".TO",
      TORONTO: ".TO",
      LONDON: ".L",
      "HONG KONG": ".HK",
      "JOHANNESBURG STOCK EXCHANGE": ".JO",
      FRANKFURT: ".F",
      PARIS: ".PA",
      TOKYO: ".T",
    });
    expect(YAHOO_LISTING_CURRENCY_BY_EXCHANGE).toMatchObject({
      Frankfurt: "EUR",
      Paris: "EUR",
      Tokyo: "JPY",
    });
    expect(IMPORT_CURRENCY_BY_EXCHANGE).toMatchObject({
      NYSEARCA: "USD",
      LON: "GBP",
      FRA: "EUR",
      EPA: "EUR",
      TYO: "JPY",
      HKG: "HKD",
      JNB: "ZAR",
    });
  });
});

describe("canonicalExchangeCode / countryForExchange", () => {
  it("resolves every row's code and aliases, case-insensitively, to the row", () => {
    for (const row of EXCHANGE_TABLE) {
      for (const name of [row.code, ...row.aliases]) {
        expect(canonicalExchangeCode(name)).toBe(row.code);
        expect(canonicalExchangeCode(` ${name.toLowerCase()} `)).toBe(row.code);
        expect(countryForExchange(name)).toBe(row.country);
      }
    }
  });

  it("knows the display names Yahoo stored before the exchanges were supported", () => {
    expect(canonicalExchangeCode("Jakarta")).toBe("IDX");
    expect(countryForExchange("Kuala Lumpur Stock Exchange")).toBe("Malaysia");
    expect(canonicalExchangeCode("São Paulo")).toBe("BVMF");
  });

  it("returns null for an unknown or empty name", () => {
    expect(canonicalExchangeCode("Nowhere")).toBeNull();
    expect(canonicalExchangeCode(null)).toBeNull();
    expect(countryForExchange("")).toBeNull();
  });
});
