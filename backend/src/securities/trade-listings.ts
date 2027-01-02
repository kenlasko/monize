import type { EntityManager } from "typeorm";
import { Security } from "./entities/security.entity";

/** The most listings one ticker is looked up against. */
const MAX_TRADE_LISTINGS = 10;

/**
 * The characters a ticker may separate its parts with. Brokers and price
 * providers each pick their own (`ETHX.B`, `ETHX-B`, `ETHX_B`, `ETHX:B`), so
 * they all read as the first one here.
 */
const TICKER_SEPARATORS = "-_:.";
const SEPARATOR = TICKER_SEPARATORS[0];
const OTHER_SEPARATORS = TICKER_SEPARATORS.slice(1);

/**
 * A ticker in the form two spellings of it share: lower case, every separator
 * the same. Replaced, never removed: `ETHXB` is not `ETHX-B`. What
 * `tradeSymbolMatchSql` is bound to.
 */
export function tradeTickerKey(ticker: string): string {
  return [...ticker.trim().toLowerCase()]
    .map((char) => (OTHER_SEPARATORS.includes(char) ? SEPARATOR : char))
    .join("");
}

/**
 * Whether `column` holds a symbol a broker's ticker can mean: the ticker (any
 * case, any separator), alone or followed by an exchange suffix. The suffix
 * starts with a real dot, or `ETHX` would find the share class `ETHX-B` and
 * `BTC` the pair `BTC-CAD`. The one rule behind the security lookup, the
 * "already booked" check and the link's candidates. `key` is the placeholder
 * `tradeTickerKey` is bound to; NULL matches nothing.
 */
export function tradeSymbolMatchSql(column: string, key: string): string {
  const text = `CAST(${key} AS text)`;
  const columnKey = `TRANSLATE(LOWER(${column}), '${OTHER_SEPARATORS}', '${SEPARATOR.repeat(OTHER_SEPARATORS.length)}')`;
  return `(LEFT(${columnKey}, LENGTH(${text})) = ${text}
           AND SUBSTR(${column}, LENGTH(${text}) + 1, 1) IN ('', '.'))`;
}

/** Whether `symbol` is the ticker, in any spelling, with no exchange suffix. */
export function isExactTradeSymbol(ticker: string, symbol: string): boolean {
  return tradeTickerKey(symbol) === tradeTickerKey(ticker);
}

/**
 * Whether the listings found for a ticker spell it with different separators
 * (`ETHX.B` beside `ETHX-B.TO`): different securities the email cannot tell
 * apart. The same spelling on two exchanges (`XCNS.TO`, `XCNS.NE`) is not.
 */
export function spellsTickerDifferently(
  ticker: string,
  listings: readonly Pick<Security, "symbol">[],
): boolean {
  const { length } = tradeTickerKey(ticker);
  return (
    new Set(listings.map(({ symbol }) => symbol.toLowerCase().slice(0, length)))
      .size > 1
  );
}

/**
 * The user's active securities a broker's ticker can mean, strictly: the
 * symbol itself (any case, any separator) or the symbol with an exchange
 * suffix (`XCNS` finds `XCNS.TO`, `ETHX.B` finds `ETHX-B.TO`), never a name or
 * a fragment. The one query behind
 * `SecuritiesService.resolveByTradeSymbol` and the trade reader's currency
 * fallback, so both see the same listings.
 */
export async function findTradeListings(
  m: EntityManager,
  userId: string,
  ticker: string,
): Promise<Security[]> {
  const symbol = (ticker ?? "").trim();
  if (!symbol) return [];
  return m
    .getRepository(Security)
    .createQueryBuilder("security")
    .where("security.userId = :userId", { userId })
    .andWhere("security.isActive = true")
    .andWhere(tradeSymbolMatchSql("security.symbol", ":ticker"), {
      ticker: tradeTickerKey(symbol),
    })
    .orderBy("security.symbol", "ASC")
    .take(MAX_TRADE_LISTINGS)
    .getMany();
}

/**
 * The currency a ticker trades in for this user: the one currency all its
 * listings share, else null (no listing, or listings in two currencies, which
 * the ticker alone cannot choose between).
 */
export async function tradeListingsCurrency(
  m: EntityManager,
  userId: string,
  ticker: string,
): Promise<string | null> {
  const codes = new Set(
    (await findTradeListings(m, userId, ticker)).map((row) =>
      row.currencyCode.toUpperCase(),
    ),
  );
  return codes.size === 1 ? [...codes][0] : null;
}
