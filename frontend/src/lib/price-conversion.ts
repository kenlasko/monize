import { isKnownIsoCurrency } from './iso-currency';

/** The `<COIN>-<FIAT>` symbol convention: the fiat is three letters after the last hyphen. */
const CRYPTO_PAIR = /^[A-Z0-9][A-Z0-9-]*-([A-Z]{3})$/i;

/** The currency a coin's pair is quoted in, and the one its prices are converted to. */
export interface PriceConversion {
  from: string;
  to: string;
}

/**
 * Whether the server converts a security's prices, and between which
 * currencies: the client's reading of `priceConversionOf` in
 * `backend/src/securities/price-currency.util.ts`, for telling the reader
 * before they save. The server decides; this never touches a figure.
 */
export function priceConversionOf(security: {
  symbol?: string | null;
  securityType?: string | null;
  currencyCode?: string | null;
  quoteProvider?: string | null;
}): PriceConversion | null {
  if (security.securityType !== 'CRYPTO' || security.quoteProvider === 'html_table') return null;
  const to = security.currencyCode?.trim().toUpperCase();
  const from = CRYPTO_PAIR.exec(security.symbol?.trim() ?? '')?.[1].toUpperCase();
  if (!to || !from || from === to || !isKnownIsoCurrency(from)) return null;
  return { from, to };
}
