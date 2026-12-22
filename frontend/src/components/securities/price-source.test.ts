import { describe, expect, it } from 'vitest';
import {
  formatPriceSource,
  isTransactionPriceSource,
  priceSourceBadgeClass,
} from './SecurityListParts';

const t = () => 'Bond engine';

describe('a price derived from a trade', () => {
  // The backend stores a trade's price with its action, lower-cased, as the
  // source; a refinement (a short sale, a cover, a redemption) is a trade too.
  it.each([
    'buy',
    'sell',
    'reinvest',
    'reinvest_capital_gain_medium',
    'redeem',
    'short_sell',
    'buy_to_cover',
    'transfer_in',
    'transfer_out',
  ])('names %s as a transaction price, in the transaction colour', (source) => {
    expect(isTransactionPriceSource(source)).toBe(true);
    expect(formatPriceSource(source, t)).toBe('Txn');
    expect(priceSourceBadgeClass(source)).toContain('amber');
  });

  it('names a converted price after its provider, in the provider colour', () => {
    const translate = (key: string, values?: { provider: string }) =>
      key === 'priceSourceConverted' ? `${values?.provider} (converted)` : key;
    expect(formatPriceSource('yahoo_finance_fx', translate)).toBe('Yahoo (converted)');
    expect(priceSourceBadgeClass('yahoo_finance_fx')).toBe(priceSourceBadgeClass('yahoo_finance'));
  });

  it('leaves a provider or an unknown source as it was', () => {
    expect(isTransactionPriceSource('yahoo_finance')).toBe(false);
    expect(isTransactionPriceSource(null)).toBe(false);
    expect(formatPriceSource('some_feed', t)).toBe('some_feed');
    expect(priceSourceBadgeClass('some_feed')).toContain('gray');
  });
});
