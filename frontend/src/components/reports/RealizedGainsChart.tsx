'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { gainLossColor } from '@/lib/format';
import { chartColors } from '@/lib/chart-colors';
import { pageSumSign } from '@/lib/page-total';
import {
  periodRange,
  type RealizedGainGroup,
  type RealizedGainGrouping,
  type RealizedGainPeriod,
} from '@/lib/realized-gain-groups';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { EmptyState } from '@/components/ui/EmptyState';
import { CARD_CLASS } from '@/components/ui/Card';
import {
  CHART_GRID_PROPS,
  CHART_GRID_PROPS_HORIZONTAL_BARS,
  CHART_TOOLTIP_CLASS,
} from '@/lib/chart-style';

interface ChartPoint {
  label: string;
  /** `null` for a period whose gain is unknown: no bar, never a zero. */
  gain: number | null;
}

function GainTooltip({ active, payload, fmtValue }: {
  active?: boolean;
  payload?: Array<{ value: number | null; payload: ChartPoint }>;
  fmtValue: (v: number) => string;
}) {
  if (!active || !payload?.length) return null;
  const data = payload[0];
  const value = data.value;
  if (value === null) return null;
  return (
    <div className={CHART_TOOLTIP_CLASS}>
      <p className="font-medium text-gray-900 dark:text-gray-100">{data.payload.label}</p>
      <p className={`text-sm ${gainLossColor(value)}`}>
        {value >= 0 ? '+' : ''}{fmtValue(value)}
      </p>
    </div>
  );
}

interface RealizedGainsChartProps {
  groups: readonly RealizedGainGroup[];
  grouping: RealizedGainGrouping;
  period: RealizedGainPeriod;
  /** The row's label: the symbol, or the period's readable name. */
  labelFor: (group: Pick<RealizedGainGroup, 'key'>) => string;
  fmtValue: (v: number) => string;
}

const PERIOD_TITLE_KEY: Record<RealizedGainPeriod, string> = {
  month: 'realizedGains.byMonthTitle',
  year: 'realizedGains.byYearTitle',
};

/**
 * The realized gain per security (horizontal bars), or per month or year
 * (columns over every period from the first sale to the last, so the axis
 * is spaced by elapsed time).
 */
export function RealizedGainsChart({
  groups,
  grouping,
  period,
  labelFor,
  fmtValue,
}: RealizedGainsChartProps) {
  const t = useTranslations('reports');
  const { formatCurrencyAxis } = useNumberFormat();
  const byDate = grouping === 'date';

  // A row's gain is drawn as its own single rounding, and a gain that reads
  // 0.00 while its sign says it moved money keeps its bar (rule 8).
  const chartData = useMemo((): ChartPoint[] => {
    if (!byDate) {
      return groups
        .filter((g) => g.unknownCount === 0 && pageSumSign(g.sums.realizedGain) !== 0)
        .map((g) => ({ label: labelFor(g), gain: g.realizedGain }));
    }
    const byKey = new Map(groups.map((g) => [g.key, g]));
    return periodRange([...byKey.keys()], period).map((key) => {
      const group = byKey.get(key);
      // A period with no sale realized nothing: a known zero.
      if (!group) return { label: labelFor({ key }), gain: 0 };
      return {
        label: labelFor(group),
        gain: group.unknownCount > 0 ? null : group.realizedGain,
      };
    });
  }, [byDate, groups, period, labelFor]);

  const hasBars = byDate
    ? groups.some((g) => g.unknownCount === 0 && pageSumSign(g.sums.realizedGain) !== 0)
    : chartData.length > 0;

  return (
    <div className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
        {t(byDate ? PERIOD_TITLE_KEY[period] : 'realizedGains.bySecurityTitle')}
      </h3>
      {!hasBars ? (
        <EmptyState title={t('realizedGains.noGainsLosses')} />
      ) : (
        <div className="h-80">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            {byDate ? (
              <BarChart data={chartData} margin={{ left: 0, right: 10 }}>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={formatCurrencyAxis} />
                <Tooltip content={<GainTooltip fmtValue={fmtValue} />} />
                <Bar
                  dataKey="gain"
                  name={t('realizedGains.realizedGainLoss')}
                  fill={chartColors.income}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            ) : (
              <BarChart data={chartData} layout="vertical" margin={{ left: 0, right: 10 }}>
                <CartesianGrid {...CHART_GRID_PROPS_HORIZONTAL_BARS} />
                <XAxis type="number" tickFormatter={formatCurrencyAxis} />
                <YAxis type="category" dataKey="label" width={60} tick={{ fontSize: 12 }} />
                <Tooltip content={<GainTooltip fmtValue={fmtValue} />} />
                <Bar
                  dataKey="gain"
                  name={t('realizedGains.realizedGainLoss')}
                  fill={chartColors.income}
                  radius={[0, 4, 4, 0]}
                />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
