import type { BelowZeroForecast } from '@/lib/forecast-below-zero';
import { paysLoanAmong } from '@/lib/forecast';
import type { CashFlowForecastPoint, ForecastProjection } from '@/lib/forecast-projection';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import {
  changeNotice,
  compareBelowZero,
  forecastMarks,
  mergeForecasts,
  type BelowZeroChanges,
  type ForecastMarks,
  type WhatIfNotice,
  type WhatIfPoint,
} from './compare';
import type { WhatIfChange } from './plan';
import { simulatedScheduleOwner, simulateWhatIf } from './simulate';

/** Why the scenario has no line (docs/specs/bills-what-if.md section 6). */
export type WhatIfWithheld =
  /** The chart itself cannot be drawn, and says why. */
  | { reason: 'baseline' }
  /** A changed bill pays a loan the chart shows. */
  | { reason: 'loan'; names: string[] }
  | { reason: 'missingRates'; currencies: string[] }
  /** Payments into an account of another currency, whose amount there is set when they post. */
  | { reason: 'crossCurrency'; names: string[] }
  /** Payments whose amount is not known. */
  | { reason: 'unknownAmounts'; names: string[] };

/** Both lines and their summaries, in the chart's currency. */
export interface WhatIfOverlay {
  points: WhatIfPoint[];
  baseline: ForecastMarks;
  scenario: ForecastMarks;
}

export interface WhatIfScenario {
  overlay: WhatIfOverlay | null;
  withheld: WhatIfWithheld | null;
  belowZero: BelowZeroChanges;
}

/** What of the chart's own forecast a scenario is compared with and built by. */
export interface WhatIfBaseline {
  points: CashFlowForecastPoint[];
  chartCurrency: string;
  orderedAccountIds: string[];
  summary: { startingBalance: number };
  belowZero: BelowZeroForecast;
  project: (schedules: ScheduledTransaction[]) => ForecastProjection;
  projectBelowZero: (schedules: ScheduledTransaction[]) => BelowZeroForecast;
}

/** The forecast of the schedules as `enabled` makes them, and why it is not shown if it is not. */
function projectChanges(
  schedules: ScheduledTransaction[],
  accounts: Account[],
  enabled: readonly WhatIfChange[],
  baseline: WhatIfBaseline,
) {
  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const { outcomes, changedScheduleIds, ...simulated } = simulateWhatIf(schedules, enabled, accountsById);

  const nameOf = (id: string): string | undefined => {
    const owner = simulatedScheduleOwner(id);
    return (
      schedules.find((s) => s.id === owner)?.name ??
      enabled.flatMap((c) => (c.kind === 'new' && c.id === owner ? [c.name] : []))[0]
    );
  };
  const namesOf = (ids: readonly string[]) => [...new Set(ids.flatMap((id) => nameOf(id) ?? []))];

  const loanBills = simulated.schedules.filter(
    (s) =>
      changedScheduleIds.has(simulatedScheduleOwner(s.id)) &&
      paysLoanAmong(s, accounts, baseline.orderedAccountIds),
  );
  const projection = baseline.project(simulated.schedules);

  const withheld = ((): WhatIfWithheld | null => {
    if (baseline.points.length === 0) return { reason: 'baseline' };
    if (loanBills.length > 0) return { reason: 'loan', names: namesOf(loanBills.map((s) => s.id)) };
    if (projection.missingCurrencies.length > 0) {
      return { reason: 'missingRates', currencies: projection.missingCurrencies };
    }
    if (projection.crossCurrencyCredits.length > 0) {
      return { reason: 'crossCurrency', names: namesOf(projection.crossCurrencyCredits) };
    }
    const unknown = [...projection.unknownEstimates, ...projection.unknownLoanCredits];
    return projection.points.length === 0 || unknown.length > 0
      ? { reason: 'unknownAmounts', names: namesOf(unknown) }
      : null;
  })();

  return { schedules: simulated.schedules, outcomes, projection, withheld };
}

/**
 * The scenario of the switched-on `changes`, or `null` when none is: the chart
 * is then its own (INV-WHATIF-002).
 */
export function buildWhatIfScenario(
  schedules: ScheduledTransaction[],
  accounts: Account[],
  changes: readonly WhatIfChange[],
  baseline: WhatIfBaseline,
): WhatIfScenario | null {
  const enabled = changes.filter((change) => change.enabled);
  if (enabled.length === 0) return null;
  const { schedules: changed, projection, withheld } = projectChanges(schedules, accounts, enabled, baseline);

  const starting = baseline.summary.startingBalance;
  const overlay: WhatIfOverlay | null = withheld
    ? null
    : {
        points: mergeForecasts(baseline.points, projection.points, baseline.chartCurrency),
        baseline: forecastMarks(baseline.points, starting),
        scenario: forecastMarks(projection.points, starting),
      };

  return {
    overlay,
    withheld,
    belowZero: compareBelowZero(baseline.belowZero, baseline.projectBelowZero(changed)),
  };
}

/**
 * What to know about each switched-on change, by its id. A forecast per change,
 * so it is worked out for the plan and not for every letter typed in the form.
 */
export function whatIfNotices(
  schedules: ScheduledTransaction[],
  accounts: Account[],
  changes: readonly WhatIfChange[],
  baseline: WhatIfBaseline,
): ReadonlyMap<string, WhatIfNotice> {
  const enabled = changes.filter((change) => change.enabled);
  if (enabled.length === 0) return new Map();
  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const { outcomes, projection, withheld } = projectChanges(schedules, accounts, enabled, baseline);

  /**
   * Whether the scenario would be another one without this change, or `null`
   * when that cannot be told. Not whether the change moves the chart by itself:
   * one payment kept at the old amount does nothing without the new one.
   */
  const movesChart = (change: WhatIfChange): boolean | null => {
    if (withheld) return null;
    const rest = enabled.filter((other) => other !== change);
    const without = baseline.project(simulateWhatIf(schedules, rest, accountsById).schedules);
    if (without.points.length === 0) return null;
    return mergeForecasts(without.points, projection.points, baseline.chartCurrency).some((p) => p.difference !== 0);
  };
  const lastDay = baseline.points[baseline.points.length - 1]?.date;
  return new Map(
    enabled.flatMap((change): [string, WhatIfNotice][] => {
      const notice = changeNotice(change, outcomes.get(change.id), movesChart(change), lastDay);
      return notice ? [[change.id, notice]] : [];
    }),
  );
}
