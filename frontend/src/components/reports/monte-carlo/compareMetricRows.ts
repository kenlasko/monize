import {
  MonteCarloScenario,
  PercentileBand,
  SimulationResult,
} from '@/lib/monte-carlo';
import type { NumberFormatters } from '@/hooks/useNumberFormat';

export type RowFormat = 'currency' | 'percent' | 'number' | 'text' | 'boolean' | 'instant';

export type ScenarioContext = {
  scenario: MonteCarloScenario;
  result: SimulationResult | null;
};

// A run may have used the current balance or historical returns, so what it
// actually ran with (the snapshot) wins over the stored scenario field.
function ranInput(
  ctx: ScenarioContext,
  key: 'startingValue' | 'expectedReturn' | 'volatility',
): number {
  const ran = ctx.result?.inputsSnapshot?.[key];
  return typeof ran === 'number' ? ran : Number(ctx.scenario[key]);
}

export type MetricRow = {
  key: string;
  /** Key in the `reports` namespace; resolved by `metricRowLabel`. */
  labelKey: string;
  /** ICU arguments for `labelKey`. */
  labelValues?: Record<string, string>;
  /** A percentile band (p10, p50, p90) appended to the label. */
  percentile?: string;
  format: RowFormat;
  /**
   * Returns the cell value for a scenario column. Return `null` when the
   * datum is not available (renders as `—`).
   */
  accessor: (ctx: ScenarioContext) => number | string | boolean | null;
  /** Marks the row as the start of a new subgroup within the parent group. */
  subgroupStart?: boolean;
};

export type RowGroup = {
  key: string;
  /** Key in the `reports` namespace. */
  labelKey: string;
  rows: MetricRow[];
};

/**
 * The locale-aware formatters this pure module needs, supplied by the caller.
 *
 * This module cannot call `useNumberFormat()` -- it is not a component -- and it
 * must not reach for `toFixed`/`toLocaleString` either: the first is `.` in
 * every locale and the second follows the *browser*, which is exactly what an
 * explicit `numberFormat` preference overrides. So the caller passes the hook's
 * own functions down. Percentages arrive here as fractions (0.0725 = 7.25%)
 * while `formatPercent` takes percentage units, hence the x100 at the seam.
 *
 * An instant (a run's timestamp) is formatted by `useDateFormat` for the same
 * reason, and a run that never happened reads as the caller's translated
 * `neverLabel` rather than an English literal.
 */
export type CompareCellFormatters = NumberFormatters & {
  formatInstant: (isoInstant: string) => string;
  neverLabel: string;
  yesLabel: string;
  noLabel: string;
};

/** The `reports` namespace translator, as much of it as the labels need. */
type ReportsTranslator = (key: string, values?: Record<string, string>) => string;

const M = 'monteCarloComparePage.metrics';

/** A row's label in the reader's language, with its percentile band if any. */
export function metricRowLabel(t: ReportsTranslator, row: MetricRow): string {
  const label = t(row.labelKey, row.labelValues);
  return row.percentile
    ? t(`${M}.withPercentile`, { label, percentile: row.percentile })
    : label;
}

export function formatPercent(
  value: number | null,
  formatters: Pick<CompareCellFormatters, 'formatPercent'>,
  dp = 2,
): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return formatters.formatPercent(value * 100, dp);
}

export function formatCellValue(
  value: number | string | boolean | null,
  format: RowFormat,
  formatters: CompareCellFormatters,
): string {
  if (format === 'instant') {
    if (value === null) return formatters.neverLabel;
    return typeof value === 'string' ? formatters.formatInstant(value) : '—';
  }
  if (value === null) return '—';
  if (format === 'text') return String(value);
  if (format === 'boolean') return value ? formatters.yesLabel : formatters.noLabel;
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (format === 'currency') return formatters.formatCurrency(value);
  if (format === 'percent') return formatPercent(value, formatters);
  // A count, not money: no fixed decimals, but still the user's separators.
  return formatters.formatNumber(value, 0);
}

const last = <T>(arr: T[] | undefined): T | null =>
  arr && arr.length > 0 ? arr[arr.length - 1] : null;

const fromBand = (
  pick: (s: SimulationResult['performanceSummary']) => PercentileBand,
  key: keyof PercentileBand,
) => (ctx: ScenarioContext) =>
  ctx.result ? pick(ctx.result.performanceSummary)[key] : null;

const PERFORMANCE_METRICS: Array<{
  format: 'currency' | 'percent';
  pick: (s: SimulationResult['performanceSummary']) => PercentileBand;
  keyBase: string;
}> = [
  {
    format: 'percent',
    pick: (s) => s.twrNominal,
    keyBase: 'twrNominal',
  },
  {
    format: 'percent',
    pick: (s) => s.twrReal,
    keyBase: 'twrReal',
  },
  {
    format: 'currency',
    pick: (s) => s.endBalanceNominal,
    keyBase: 'endBalanceNominal',
  },
  {
    format: 'currency',
    pick: (s) => s.endBalanceReal,
    keyBase: 'endBalanceReal',
  },
  {
    format: 'percent',
    pick: (s) => s.meanReturnNominal,
    keyBase: 'meanReturnNominal',
  },
  {
    format: 'percent',
    pick: (s) => s.annualizedVolatility,
    keyBase: 'annualizedVolatility',
  },
  {
    format: 'percent',
    pick: (s) => s.maxDrawdown,
    keyBase: 'maxDrawdown',
  },
  {
    format: 'percent',
    pick: (s) => s.maxDrawdownExcludingCashflows,
    keyBase: 'maxDrawdownExcludingCashflows',
  },
  {
    format: 'percent',
    pick: (s) => s.safeWithdrawalRate,
    keyBase: 'safeWithdrawalRate',
  },
  {
    format: 'percent',
    pick: (s) => s.perpetualWithdrawalRate,
    keyBase: 'perpetualWithdrawalRate',
  },
];

const performanceRows: MetricRow[] = PERFORMANCE_METRICS.flatMap(
  ({ format, pick, keyBase }, metricIdx) =>
    (['p10', 'p50', 'p90'] as const).map<MetricRow>((p, pIdx) => ({
      key: `${keyBase}.${p}`,
      labelKey: `${M}.${keyBase}`,
      percentile: p,
      format,
      accessor: fromBand(pick, p),
      subgroupStart: pIdx === 0 && metricIdx > 0,
    })),
);

export const ROW_GROUPS: RowGroup[] = [
  {
    key: 'identity',
    labelKey: 'monteCarloComparePage.groups.identity',
    rows: [
      {
        key: 'name',
        labelKey: `${M}.name`,
        format: 'text',
        accessor: (ctx) => ctx.scenario.name,
      },
      {
        key: 'lastRunAt',
        labelKey: `${M}.lastRunAt`,
        format: 'instant',
        // Prefer the freshly-returned run timestamp so Re-run reflects
        // immediately; fall back to the persisted scenario value.
        accessor: (ctx) => ctx.result?.ranAt ?? ctx.scenario.lastRunAt ?? null,
      },
    ],
  },
  {
    key: 'inputs',
    labelKey: 'monteCarloComparePage.groups.inputs',
    rows: [
      {
        key: 'startingValue',
        labelKey: `${M}.startingValue`,
        format: 'currency',
        accessor: (ctx) => ranInput(ctx, 'startingValue'),
      },
      {
        key: 'yearsToRetirement',
        labelKey: `${M}.yearsToRetirement`,
        format: 'number',
        accessor: (ctx) => ctx.scenario.yearsToRetirement,
      },
      {
        key: 'annualContribution',
        labelKey: `${M}.annualContribution`,
        format: 'currency',
        accessor: (ctx) => Number(ctx.scenario.annualContribution),
      },
      {
        key: 'contributionGrowthRate',
        labelKey: `${M}.contributionGrowthRate`,
        format: 'percent',
        accessor: (ctx) => Number(ctx.scenario.contributionGrowthRate),
      },
      {
        key: 'yearsInRetirement',
        labelKey: `${M}.yearsInRetirement`,
        format: 'number',
        accessor: (ctx) => ctx.scenario.yearsInRetirement,
      },
      {
        key: 'annualWithdrawal',
        labelKey: `${M}.annualWithdrawal`,
        format: 'currency',
        accessor: (ctx) => Number(ctx.scenario.annualWithdrawal),
      },
      {
        key: 'expectedReturn',
        labelKey: `${M}.expectedReturn`,
        format: 'percent',
        accessor: (ctx) => ranInput(ctx, 'expectedReturn'),
      },
      {
        key: 'volatility',
        labelKey: `${M}.volatility`,
        format: 'percent',
        accessor: (ctx) => ranInput(ctx, 'volatility'),
      },
      {
        key: 'inflationRate',
        labelKey: `${M}.inflationRate`,
        format: 'percent',
        accessor: (ctx) => Number(ctx.scenario.inflationRate),
      },
      {
        key: 'simulationCount',
        labelKey: `${M}.simulationCount`,
        format: 'number',
        accessor: (ctx) => ctx.scenario.simulationCount,
      },
      {
        key: 'accountCount',
        labelKey: `${M}.accountCount`,
        format: 'number',
        accessor: (ctx) => ctx.scenario.accountIds.length,
      },
      {
        key: 'showRealValues',
        labelKey: `${M}.showRealValues`,
        format: 'boolean',
        accessor: (ctx) => ctx.scenario.showRealValues,
      },
      {
        key: 'useHistoricalReturns',
        labelKey: `${M}.useHistoricalReturns`,
        format: 'boolean',
        accessor: (ctx) => ctx.scenario.useHistoricalReturns,
      },
      {
        key: 'targetValue',
        labelKey: `${M}.targetValue`,
        format: 'currency',
        accessor: (ctx) =>
          ctx.scenario.targetValue == null
            ? null
            : Number(ctx.scenario.targetValue),
      },
    ],
  },
  {
    key: 'finalDistribution',
    labelKey: 'monteCarloComparePage.groups.finalDistribution',
    rows: [
      {
        key: 'mean',
        labelKey: `${M}.mean`,
        format: 'currency',
        accessor: (ctx) => ctx.result?.finalDistribution.mean ?? null,
      },
      {
        key: 'median',
        labelKey: `${M}.median`,
        format: 'currency',
        accessor: (ctx) => ctx.result?.finalDistribution.median ?? null,
      },
      {
        key: 'stdev',
        labelKey: `${M}.stdev`,
        format: 'currency',
        accessor: (ctx) => ctx.result?.finalDistribution.stdev ?? null,
      },
      {
        key: 'depletionRate',
        labelKey: `${M}.depletionRate`,
        format: 'percent',
        accessor: (ctx) => ctx.result?.finalDistribution.depletionRate ?? null,
      },
    ],
  },
  {
    key: 'finalYearBands',
    labelKey: 'monteCarloComparePage.groups.finalYearBands',
    rows: (['p10', 'p25', 'p50', 'p75', 'p90'] as const).map((p) => ({
      key: `finalYear.${p}`,
      labelKey: `${M}.finalYearBand`,
      labelValues: { percentile: p },
      format: 'currency',
      accessor: (ctx) => last(ctx.result?.percentiles[p]),
    })),
  },
  {
    key: 'performance',
    labelKey: 'monteCarloComparePage.groups.performance',
    rows: performanceRows,
  },
  {
    key: 'outcome',
    labelKey: 'monteCarloComparePage.groups.outcome',
    rows: [
      {
        key: 'successRate',
        labelKey: `${M}.successRate`,
        format: 'percent',
        accessor: (ctx) => ctx.result?.successRate ?? null,
      },
    ],
  },
];
