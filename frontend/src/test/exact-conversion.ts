import { FxConversion } from '@/lib/fx-conversion';

/**
 * A test's double converter as the exact one a total folds
 * (`useExchangeRates().conversionToDefault`): the converted double held as
 * itself, `null` kept. Lets a suite that drives its rates through a
 * `convertToDefault` mock feed the same rates to a component's totals.
 */
export function exactly(
  convert: (amount: number, currency: string) => number | null,
): (amount: number, currency: string) => FxConversion | null {
  return (amount, currency) => {
    const value = convert(amount, currency);
    return value === null ? null : FxConversion.identity(value);
  };
}
