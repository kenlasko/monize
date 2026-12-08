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

/**
 * A `useExchangeRates` mock with `conversionToDefault` derived from its own
 * `convertToDefault`, so a suite's rate table reaches the exact totals too.
 */
export function withExactConversion<
  T extends { convertToDefault: (amount: number, currency: string) => number | null },
>(api: T): T & { conversionToDefault: (amount: number, currency: string) => FxConversion | null } {
  return { ...api, conversionToDefault: exactly(api.convertToDefault) };
}
