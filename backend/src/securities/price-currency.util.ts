import { cryptoPairFiat } from "./providers/crypto-pair.util";
import {
  normalizeQuoteCurrency,
  verifyProviderCurrency,
} from "./providers/quote-currency.util";

/** What decides whether, and from which currency, a security is converted. */
export interface PricedSecurity {
  readonly symbol: string;
  readonly securityType: string | null;
  readonly currencyCode: string | null;
  readonly quoteProvider?: string | null;
}

/** The pair's currency (`from`) and the security's own (`to`). */
export interface PriceConversion {
  readonly from: string;
  readonly to: string;
}

/**
 * The conversion a coin's price needs, or null for a security priced in its own
 * currency: a CRYPTO security whose `<COIN>-<FIAT>` symbol names a fiat other
 * than the currency it is recorded in (`docs/specs/crypto-price-conversion.md`
 * decision 1).
 *
 * A security priced from a web page is never one: its symbol is whatever its
 * owner typed, and the page, not the symbol, says which currency it lists.
 */
export function priceConversionOf(
  security: PricedSecurity,
): PriceConversion | null {
  if (security.securityType !== "CRYPTO") return null;
  if (security.quoteProvider === "html_table") return null;
  const to = normalizeQuoteCurrency(security.currencyCode);
  const from = cryptoPairFiat(security.symbol);
  if (!to || !from || from === to) return null;
  return { from, to };
}

/**
 * Whether an edit changes how the security's prices are converted: it starts
 * or stops being a pair to convert, or becomes another coin, pair currency or
 * security currency.
 */
export function conversionChanged(
  before: PricedSecurity,
  after: PricedSecurity,
): boolean {
  const was = priceConversionOf(before);
  const now = priceConversionOf(after);
  if (!was || !now) return was !== now;
  return (
    was.from !== now.from || was.to !== now.to || before.symbol !== after.symbol
  );
}

/** Whether an edit changed the currency a security's stored prices are in. */
export function currencyChanged(
  before: PricedSecurity,
  after: PricedSecurity,
): boolean {
  return (
    normalizeQuoteCurrency(before.currencyCode) !==
    normalizeQuoteCurrency(after.currencyCode)
  );
}

/** Whether an edit made the symbol another coin's, not another pair of it. */
export function coinChanged(
  before: PricedSecurity,
  after: PricedSecurity,
): boolean {
  const coin = ({ symbol }: PricedSecurity) =>
    (cryptoPairFiat(symbol)
      ? symbol.slice(0, symbol.lastIndexOf("-"))
      : symbol
    ).toUpperCase();
  return coin(before) !== coin(after);
}

/** What may be done with a provider's price for one security. */
export type PriceCurrencyDecision =
  | {
      readonly action: "store";
      /** Set when nobody could confirm the currency; stored with a warning. */
      readonly unverified?: "provider-silent" | "security-unset";
    }
  | { readonly action: "convert"; readonly conversion: PriceConversion }
  | {
      readonly action: "refuse";
      readonly configured: string;
      /** Null when the provider named no currency for a pair to convert. */
      readonly reported: string | null;
    };

/**
 * The one decision every price write makes from the currency the provider
 * reported (INV-PRICE-001, INV-PRICE-002).
 *
 * A pair to convert is accepted only when the provider confirms the pair's own
 * currency. Silence, which is stored unverified for every other security, is
 * refused here: the symbol says the number is not in the security's currency,
 * so storing it would record dollars as rand.
 */
export function decidePriceCurrency(
  security: PricedSecurity,
  reported: string | null | undefined,
): PriceCurrencyDecision {
  const conversion = priceConversionOf(security);
  if (conversion) {
    const quoted = normalizeQuoteCurrency(reported);
    return quoted === conversion.from
      ? { action: "convert", conversion }
      : { action: "refuse", configured: conversion.to, reported: quoted };
  }
  const verdict = verifyProviderCurrency(security.currencyCode, reported);
  if (!verdict.accepted) {
    return {
      action: "refuse",
      configured: verdict.configured,
      reported: verdict.reported,
    };
  }
  return verdict.verified
    ? { action: "store" }
    : { action: "store", unverified: verdict.reason };
}

const CONVERTED_SUFFIX = "_fx";

/** `security_prices.source` of a price converted from a provider's own. */
export function convertedPriceSource(source: string): string {
  return `${source}${CONVERTED_SUFFIX}`;
}
