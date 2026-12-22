import { describe, expect, it } from 'vitest';
import { priceConversionOf } from './price-conversion';

const of = (securityType: string, symbol: string, currencyCode: string, quoteProvider = '') =>
  priceConversionOf({ securityType, symbol, currencyCode, quoteProvider });

describe('priceConversionOf', () => {
  it('names both currencies of a coin priced from another currency', () => {
    expect(of('CRYPTO', ' btc-usd ', 'ZAR')).toEqual({ from: 'USD', to: 'ZAR' });
  });

  it.each([
    ['the pair is in the security currency', 'CRYPTO', 'BTC-USD', 'USD', ''],
    ['the pair is a stablecoin', 'CRYPTO', 'BTC-USDT', 'ZAR', ''],
    ['the last leg is no currency', 'CRYPTO', 'BTC-QQQ', 'ZAR', ''],
    ['the symbol is not a pair', 'CRYPTO', 'BTC', 'ZAR', ''],
    ['the security is not a coin', 'ETF', 'ABC-USD', 'ZAR', ''],
    ['no currency is chosen', 'CRYPTO', 'BTC-USD', '', ''],
    ['a web page prices it', 'CRYPTO', 'BTC-USD', 'ZAR', 'html_table'],
  ])('is null when %s', (_name, type, symbol, currency, provider) => {
    expect(of(type, symbol, currency, provider)).toBeNull();
  });
});
