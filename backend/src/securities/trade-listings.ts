import type { EntityManager } from "typeorm";
import { escapeLikePattern } from "../transactions/transaction-search.util";
import { Security } from "./entities/security.entity";

/** The most listings one ticker is looked up against. */
const MAX_TRADE_LISTINGS = 10;

/**
 * The ways, in lower case, a security's symbol may spell the ticker a broker
 * prints: the ticker itself and, when it has a dot, the same ticker with a dash
 * (a broker's `ETHX.B` is Yahoo's `ETHX-B`). One way only: a printed dash stays
 * a dash.
 */
function tradeTickerSpellings(ticker: string): string[] {
  const symbol = ticker.trim().toLowerCase();
  return symbol.includes(".")
    ? [symbol, symbol.replaceAll(".", "-")]
    : [symbol];
}

/** What `tradeSymbolMatchSql` binds for one ticker. */
export interface TradeTickerPatterns {
  /** The symbols that are the ticker, in lower case. */
  symbols: string[];
  /** LIKE patterns for the ticker with an exchange suffix. */
  suffixed: string[];
}

export function tradeTickerPatterns(ticker: string): TradeTickerPatterns {
  const symbols = tradeTickerSpellings(ticker);
  return {
    symbols,
    suffixed: symbols.map((symbol) => `${escapeLikePattern(symbol)}.%`),
  };
}

/**
 * Whether `column` holds a symbol a broker's ticker can mean: one of its
 * spellings (any case), or one with an exchange suffix. The one rule behind the
 * security lookup, the "already booked" check and the link's candidates.
 * `symbols` and `suffixed` are the placeholders `tradeTickerPatterns` is bound
 * to; both NULL match nothing.
 */
export function tradeSymbolMatchSql(
  column: string,
  symbols: string,
  suffixed: string,
): string {
  return `(LOWER(${column}) = ANY(CAST(${symbols} AS text[]))
           OR LOWER(${column}) LIKE ANY(CAST(${suffixed} AS text[])))`;
}

/** Whether `symbol` is the ticker in one of its spellings, with no exchange suffix. */
export function isExactTradeSymbol(ticker: string, symbol: string): boolean {
  return tradeTickerSpellings(ticker).includes(symbol.toLowerCase());
}

/**
 * Whether the listings found for a ticker spell it both ways (`ETHX.B` beside
 * `ETHX-B.TO`): different securities the email cannot tell apart.
 */
export function spellsTickerBothWays(
  ticker: string,
  listings: readonly Pick<Security, "symbol">[],
): boolean {
  const spellings = tradeTickerSpellings(ticker);
  return (
    spellings.length > 1 &&
    spellings.every((spelling) =>
      listings.some(({ symbol }) => symbol.toLowerCase().startsWith(spelling)),
    )
  );
}

/**
 * The user's active securities a broker's ticker can mean, strictly: the
 * symbol itself (any case, a dot also read as a dash) or the symbol with an
 * exchange suffix (`XCNS` finds `XCNS.TO`, `ETHX.B` finds `ETHX-B.TO`), never
 * a name or a fragment. The one query behind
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
    .andWhere(
      tradeSymbolMatchSql("security.symbol", ":symbols", ":suffixed"),
      tradeTickerPatterns(symbol),
    )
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
