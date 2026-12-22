import type { QuoteProviderName } from "./providers/quote-provider.interface";
import { convertedPriceSource } from "./price-currency.util";

/** `security_prices.source` of a price each provider answered. */
const PROVIDER_PRICE_SOURCE: Readonly<Record<QuoteProviderName, string>> = {
  yahoo: "yahoo_finance",
  msn: "msn_finance",
  lse: "lse",
  deutsche_boerse: "deutsche_boerse",
  html_table: "html_table",
};

export function sourceFor(provider: QuoteProviderName | undefined): string {
  return PROVIDER_PRICE_SOURCE[provider ?? "yahoo"];
}

/**
 * Every source a provider's price is stored under, converted or not: the prices
 * that can be fetched again. A manual, trade, bond-engine or imported price is
 * not one, and neither is a row that names no source.
 */
export const FETCHED_PRICE_SOURCES: readonly string[] = Object.values(
  PROVIDER_PRICE_SOURCE,
).flatMap((source) => [source, convertedPriceSource(source)]);
