import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { todayYMD } from "../common/date-utils";
import { getRequestContext } from "../common/request-context";
import { userTodayYMD } from "../common/users-by-timezone.util";
import { priceDateYmd } from "./daily-change.util";
import { MARKET_PRICED_TRADE_ACTIONS } from "./investment-replay.util";
import {
  KMY_PRICE_SOURCE,
  MNY_PRICE_SOURCE,
} from "../import/mny/writers/write-prices";

// Lowercased action names a transaction-derived price row is stored under.
// Derived from the shared trade list so a new Money-vocabulary action cannot
// write a source this guard list does not recognize (an unlisted source would
// never be overwritten or cleaned up again). It is also the whole list of rows
// a transaction-derived price may replace: another transaction price, and
// nothing else. A bond-engine row is not among them (INV-BOND-005): a
// transaction price is one lot's trade price, not the holding's value, so for a
// linked security the engine's row replaces a transaction-derived one and never
// the reverse; the engine's own upsert replaces every non-manual row, so the
// two orders end the same.
export const TRANSACTION_SOURCES = [
  ...MARKET_PRICED_TRADE_ACTIONS.map((action) => action.toLowerCase()),
  "transfer_in",
  "transfer_out",
];

/**
 * Sources a person, the ledger or a file import dates: not current before the
 * reader's today.
 */
export const USER_DATED_PRICE_SOURCES = [
  ...TRANSACTION_SOURCES,
  "manual",
  MNY_PRICE_SOURCE,
  KMY_PRICE_SOURCE,
];

/**
 * `price_date` bound for a "latest" read: exchange-dated provider rows can be
 * one calendar day ahead of the reader's day; a person's or the ledger's row is
 * not current before the reader's today. A row with no source is held to the
 * strict bound: nothing says an exchange dated it.
 */
export function notAfterTodaySql(
  asOfParam: string,
  sourcesParam: string,
  alias?: string,
): string {
  const p = alias ? `${alias}.` : "";
  return `${p}price_date <= ${asOfParam}::date + CASE WHEN COALESCE(${p}source, 'manual') = ANY(${sourcesParam}::text[]) THEN 0 ELSE 1 END`;
}

/**
 * The reader's today for a "latest" bound: the ambient user's own day (the
 * request zone, else their stored zone), so a cron under `withUserContext`
 * without a zone is not bounded by the server's date; `todayYMD()` without a
 * user.
 */
export async function readerToday(m: EntityManager): Promise<string> {
  const userId = getRequestContext()?.userId;
  return userId ? userTodayYMD(m, userId) : todayYMD();
}

/**
 * The newest close on or before `asOf` (the user's today) for each security. A
 * future-dated row (a future-dated trade's price, a mistyped manual price) is
 * not current until its day; a provider row gets one day of slack.
 */
export async function latestPriceObservations(
  m: EntityManager,
  securityIds: string[],
  asOf: string,
): Promise<Map<string, { close: number; date: string }>> {
  const observations = new Map<string, { close: number; date: string }>();
  if (securityIds.length === 0) return observations;

  const latestPrices = await m.query(
    `SELECT DISTINCT ON (security_id) security_id, close_price, price_date
     FROM security_prices
     WHERE security_id = ANY($1) AND ${notAfterTodaySql("$2", "$3")}
     ORDER BY security_id, price_date DESC`,
    [securityIds, asOf, USER_DATED_PRICE_SOURCES],
  );

  for (const price of returnedRows<{
    security_id: string;
    close_price: string;
    price_date: string | Date;
  }>(latestPrices)) {
    observations.set(price.security_id, {
      close: Number(price.close_price),
      date: priceDateYmd(price.price_date),
    });
  }
  return observations;
}
