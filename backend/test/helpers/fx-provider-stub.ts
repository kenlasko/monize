import { TestingModule } from "@nestjs/testing";
import { FxProviderChain } from "@/currencies/providers/fx-provider-chain";
import { FxObservation } from "@/currencies/providers/fx-provider.interface";

/** The `exchange_rates.source` slug a stubbed observation is stored under. */
export const STUB_FX_SOURCE = "test-stub";

/**
 * Replaces every network-reaching method of the module's `FxProviderChain`
 * with a stub, so a suite never waits on a live rate provider (Yahoo Finance,
 * NBP, ...). A write that would fetch a missing rate
 * (`ExchangeRateService.getRateForDate`, behind a cross-currency write that
 * supplies no rate) then gets its answer from `series`: the observations of
 * the pair in either orientation inside the asked window, stored and resolved
 * exactly as a provider's would be. A pair `series` does not hold reads as
 * "every carrying provider failed to answer" -- the outage answer, so nothing
 * records the window as covered -- and the write sees no rate.
 *
 * Returns the spies so a case can assert what was asked or override an answer.
 */
export function stubFxProviders(
  module: TestingModule,
  series: readonly FxObservation[] = [],
) {
  const chain = module.get(FxProviderChain, { strict: false });
  return {
    dailySeries: jest
      .spyOn(chain, "dailySeries")
      .mockImplementation(async (from, to, start, end) => {
        const points = series.filter(
          (point) =>
            ((point.from === from && point.to === to) ||
              (point.from === to && point.to === from)) &&
            point.date >= start &&
            point.date <= end,
        );
        return points.length > 0
          ? { points, answered: true, carried: true, source: STUB_FX_SOURCE }
          : { points: [], answered: false, carried: true, source: null };
      }),
    latest: jest
      .spyOn(chain, "latest")
      .mockImplementation(async (_base, quotes) => ({
        found: new Map(),
        unanswered: [...new Set(quotes)],
        uncarried: [],
      })),
    live: jest.spyOn(chain, "live").mockResolvedValue(null),
    verifyCurrency: jest.spyOn(chain, "verifyCurrency").mockResolvedValue(null),
    searchCurrency: jest.spyOn(chain, "searchCurrency").mockResolvedValue(null),
  };
}
