import { QuoteResult } from "./quote-provider.interface";

/** Exchanges whose trading week runs Sunday to Thursday. */
const SUN_THU_EXCHANGES: ReadonlySet<string> = new Set([
  "TADAWUL",
  "QSE",
  "CAI",
]);

/**
 * Derive the trading date (UTC midnight) for a quote.
 * Falls back to the most recent trading day of the exchange's week (Monday to Friday unless
 * the exchange is Sunday to Thursday) if the quote has no timestamp.
 */
export function getTradingDateFromQuote(
  quote: QuoteResult,
  exchange?: string | null,
): Date {
  if (quote.regularMarketTime) {
    const marketDate = new Date(quote.regularMarketTime * 1000);
    marketDate.setUTCHours(0, 0, 0, 0);
    return marketDate;
  }

  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  const day = date.getUTCDay();
  if (exchange && SUN_THU_EXCHANGES.has(exchange.toUpperCase())) {
    // Sunday to Thursday week: Friday and Saturday are the weekend.
    if (day === 5) date.setUTCDate(date.getUTCDate() - 1);
    else if (day === 6) date.setUTCDate(date.getUTCDate() - 2);
    return date;
  }
  if (day === 0) date.setUTCDate(date.getUTCDate() - 2);
  else if (day === 6) date.setUTCDate(date.getUTCDate() - 1);
  return date;
}
