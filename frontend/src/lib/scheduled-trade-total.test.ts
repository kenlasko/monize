import { afterEach, describe, expect, it } from 'vitest';
import { clearCurrencyDecimals, registerCurrencyDecimals } from '@/lib/currency-decimals';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { tradeTotalFromCash } from './scheduled-trade-total';

const trade = (currencyCode: string, investmentForecastExchangeRate: number | null) =>
  ({ investmentSecurity: { currencyCode }, investmentForecastExchangeRate }) as ScheduledTransaction;

describe('tradeTotalFromCash', () => {
  afterEach(clearCurrencyDecimals);

  it("is the cash in the security's currency, at its own places", () => {
    registerCurrencyDecimals([{ code: 'BTC', decimalPlaces: 8 }]);
    expect(tradeTotalFromCash(trade('EUR', 1.5), -100)).toBe(66.6667);
    expect(tradeTotalFromCash(trade('BTC', 81000), -100)).toBe(0.00123457);
  });

  it.each([null, 0])('is not known at a rate of %s', (rate) => {
    expect(tradeTotalFromCash(trade('EUR', rate), -100)).toBeNull();
  });
});
