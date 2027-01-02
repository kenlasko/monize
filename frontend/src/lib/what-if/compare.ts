import type { ForecastDataPoint, ForecastTransaction } from '@/lib/forecast';
import type { BelowZeroAccount, BelowZeroForecast } from '@/lib/forecast-below-zero';
import { moneyDecimalsForCurrency, sumMoney } from '@/lib/format';
import type { WhatIfChange } from './plan';
import { ymdPlusDays, type WhatIfOutcome } from './simulate';

/** One day of both forecasts. */
export interface WhatIfPoint {
  date: string;
  baseline: number;
  scenario: number;
  difference: number;
  /** What the scenario applies that day; the baseline's is its own chart's. */
  transactions: ForecastTransaction[];
}

/** Two known money figures, one less the other. */
export const moneyDifference = (value: number, less: number, currencyCode: string): number =>
  sumMoney([value, -less], moneyDecimalsForCurrency(currencyCode));

/**
 * Both forecasts on the union of their days. The builders leave out days on
 * which nothing moves, so on a day only one of them names, the other still
 * holds the balance it had: a known figure carried on, not a guess.
 */
export function mergeForecasts(
  baseline: readonly ForecastDataPoint[],
  scenario: readonly ForecastDataPoint[],
  currencyCode: string,
): WhatIfPoint[] {
  if (baseline.length === 0 || scenario.length === 0) return [];
  const baselineOn = new Map(baseline.map((p) => [p.date, p]));
  const scenarioOn = new Map(scenario.map((p) => [p.date, p]));
  const dates = [...new Set([...baselineOn.keys(), ...scenarioOn.keys()])].sort();
  return dates.reduce<WhatIfPoint[]>((points, date) => {
    const before = points[points.length - 1];
    const baselineBalance = baselineOn.get(date)?.balance ?? before?.baseline;
    const scenarioBalance = scenarioOn.get(date)?.balance ?? before?.scenario;
    // Both builders open on the same first day, so neither is ever missing.
    if (baselineBalance === undefined || scenarioBalance === undefined) return points;
    return [
      ...points,
      {
        date,
        baseline: baselineBalance,
        scenario: scenarioBalance,
        difference: moneyDifference(scenarioBalance, baselineBalance, currencyCode),
        transactions: scenarioOn.get(date)?.transactions ?? [],
      },
    ];
  }, []);
}

/** A forecast's opening, closing and lowest balance, the lowest with its day. */
export interface ForecastMarks {
  starting: number;
  ending: number;
  lowest: number;
  /** `null` when nothing in the period is lower than the opening balance. */
  lowestDate: string | null;
}

export function forecastMarks(points: readonly ForecastDataPoint[], starting: number): ForecastMarks {
  const low = points.reduce<ForecastDataPoint | null>(
    (lowest, p) => (p.balance < (lowest?.balance ?? starting) ? p : lowest),
    null,
  );
  return {
    starting,
    ending: points[points.length - 1]?.balance ?? starting,
    lowest: low?.balance ?? starting,
    lowestDate: low?.date ?? null,
  };
}

/** What the scenario does to the accounts bills are paid from. */
export interface BelowZeroChanges {
  /** Below zero in the scenario and not without it. */
  added: BelowZeroAccount[];
  /** Below zero in both, and further in the scenario. */
  worse: { account: BelowZeroAccount; lowestBefore: number }[];
  /** Below zero in both, and no further in the scenario. */
  still: BelowZeroAccount[];
  /** Below zero only without the scenario. */
  solved: BelowZeroAccount[];
  /** Accounts the scenario cannot say anything about. */
  unchecked: BelowZeroForecast['unchecked'];
  /** Every account was checked, and none goes below zero in the scenario. */
  clear: boolean;
}

export function compareBelowZero(baseline: BelowZeroForecast, scenario: BelowZeroForecast): BelowZeroChanges {
  const before = new Map(baseline.below.map((a) => [a.accountId, a]));
  const after = new Set(scenario.below.map((a) => a.accountId));
  // An account nothing can be said about on either side is neither new nor solved.
  const unknownBefore = new Set(baseline.unchecked.map((a) => a.accountId));
  const unknownAfter = new Set(scenario.unchecked.map((a) => a.accountId));
  const isWorse = (a: BelowZeroAccount) => a.lowestBalance < (before.get(a.accountId)?.lowestBalance ?? 0);
  const inBoth = scenario.below.filter((a) => before.has(a.accountId));
  return {
    added: scenario.below.filter((a) => !before.has(a.accountId) && !unknownBefore.has(a.accountId)),
    worse: inBoth
      .filter(isWorse)
      .map((account) => ({ account, lowestBefore: before.get(account.accountId)?.lowestBalance ?? 0 })),
    // One that could not be checked before is not news of the scenario either.
    still: scenario.below.filter((a) => unknownBefore.has(a.accountId) || (before.has(a.accountId) && !isWorse(a))),
    solved: baseline.below.filter((a) => !after.has(a.accountId) && !unknownAfter.has(a.accountId)),
    unchecked: scenario.unchecked,
    clear: scenario.below.length === 0 && scenario.unchecked.length === 0,
  };
}

/** Something about one change the reader should know (spec section 5). */
export type WhatIfNotice =
  | { kind: 'gone'; reason: NonNullable<WhatIfOutcome['gone']> }
  | { kind: 'someGone'; count: number }
  /** It moves nothing on the chart as it is set up now. */
  | { kind: 'laterThanPeriod' }
  | { kind: 'noEffect' };

/**
 * What to say about one change, from its outcome and whether it `movesChart`:
 * whether the scenario would differ without it, `null` when that is not known.
 */
export function changeNotice(
  change: WhatIfChange,
  outcome: WhatIfOutcome | undefined,
  movesChart: boolean | null,
  lastDay: string | undefined,
): WhatIfNotice | null {
  if (!outcome) return null;
  if (outcome.gone) return { kind: 'gone', reason: outcome.gone };
  if (outcome.missing > 0) return { kind: 'someGone', count: outcome.missing };
  if (movesChart !== false) return null;
  const first = firstDay(change, outcome);
  return first && lastDay && first > lastDay ? { kind: 'laterThanPeriod' } : { kind: 'noEffect' };
}

/** The first day a change acts on: its first payment's, or the earlier one it is moved to. */
function firstDay(change: WhatIfChange, outcome: WhatIfOutcome): string | null {
  const slot = change.kind === 'schedule' ? outcome.from : (outcome.slots[0] ?? null);
  const moved =
    change.kind === 'schedule'
      ? change.firstDate
      : change.kind === 'occurrences' && change.shiftDays !== null && slot
        ? ymdPlusDays(slot, change.shiftDays)
        : null;
  return slot && moved && moved < slot ? moved : slot;
}
