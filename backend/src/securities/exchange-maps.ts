import { EXCHANGE_TABLE, ExchangeRow } from "./exchange-table";

/**
 * The provider and import lookups, derived from `EXCHANGE_TABLE`. Each keeps
 * the key normalization of the lookup that reads it; none is written by hand.
 */

/** The names a row answers to at Yahoo and MSN: its code, then its aliases. */
export function exchangeNames(row: ExchangeRow): string[] {
  return [row.code, ...row.aliases];
}

/** The names a row answers to in an import: its code, then its import codes. */
export function importExchangeNames(row: ExchangeRow): string[] {
  return [row.code, ...row.importCodes];
}

/** How Yahoo and MSN normalize a stored exchange before a lookup. */
export function upperExchangeName(name: string): string {
  return name.toUpperCase().trim();
}

/** How the import normalizes an exchange: letters, digits and `-` only. */
export function importExchangeName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9-]/g, "");
}

/**
 * A name map over every row `valueOf` answers for, keyed by each of the row's
 * names under `normalize`. Insertion order is table order with the code before
 * its aliases, which `mapMsnExchangeToMonize` relies on (first key wins).
 */
function byName<V>(
  valueOf: (row: ExchangeRow) => V | null | undefined,
  normalize: (name: string) => string,
  namesOf: (row: ExchangeRow) => string[] = exchangeNames,
): Record<string, V> {
  const map: Record<string, V> = {};
  for (const row of EXCHANGE_TABLE) {
    const value = valueOf(row);
    if (value === null || value === undefined) continue;
    for (const name of namesOf(row)) {
      map[normalize(name)] = value;
    }
  }
  return map;
}

/** Yahoo: exchange name (upper-cased) to listing suffix; `""` for a US venue. */
export const YAHOO_SUFFIX_BY_EXCHANGE: Readonly<Record<string, string>> =
  byName((row) => row.yahoo?.suffix, upperExchangeName);

/** Yahoo: listing suffix (`.TO`) to the canonical code it belongs to. */
export const EXCHANGE_BY_YAHOO_SUFFIX: Readonly<Record<string, string>> =
  Object.fromEntries(
    EXCHANGE_TABLE.filter((row) => row.yahoo?.suffix).map((row) => [
      row.yahoo!.suffix,
      row.code,
    ]),
  );

/**
 * Yahoo: canonical code (exact case) to the currency of a suffixed listing.
 * A US venue's listings carry no suffix, so it has no entry: a dotted symbol
 * is never one of its listings.
 */
export const YAHOO_LISTING_CURRENCY_BY_EXCHANGE: Readonly<
  Record<string, string>
> = Object.fromEntries(
  EXCHANGE_TABLE.filter((row) => row.yahoo?.suffix && row.currency).map(
    (row) => [row.code, row.currency!],
  ),
);

/** Yahoo: exchange name (upper-cased) to what identifies it in a search result. */
export const YAHOO_MATCHERS_BY_EXCHANGE: Readonly<
  Record<string, { suffixes: string[]; displays: string[] }>
> = byName(
  (row) =>
    row.yahoo
      ? { suffixes: [row.yahoo.suffix], displays: [...row.yahoo.displays] }
      : null,
  upperExchangeName,
);

/** MSN: exchange name (upper-cased) to its ISO MIC. */
export const EXCHANGE_TO_MSN: Readonly<Record<string, string>> = byName(
  (row) => row.msnMic,
  upperExchangeName,
);

/** MSN: exchange name (upper-cased) to its trading currency. */
export const CURRENCY_BY_EXCHANGE: Readonly<Record<string, string>> = byName(
  (row) => row.currency,
  upperExchangeName,
);

/**
 * MSN: the exchange names (upper-cased) the Canadian MSN market serves, which
 * is searched first for a security on one of them.
 */
export const MSN_CANADIAN_EXCHANGES: ReadonlySet<string> = new Set(
  EXCHANGE_TABLE.filter((row) => row.country === "Canada").flatMap((row) =>
    exchangeNames(row).map(upperExchangeName),
  ),
);

/**
 * Import: exchange code (`importExchangeName`) to its trading currency. Keyed
 * by each row's code and import codes only, never its provider aliases.
 */
export const IMPORT_CURRENCY_BY_EXCHANGE: Readonly<Record<string, string>> =
  byName((row) => row.currency, importExchangeName, importExchangeNames);
