'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  gainLossColor,
  moneyDecimalsForCurrency,
  roundMoney,
  sumMoney,
} from '@/lib/format';
import { useCurrencyDecimalsVersion } from '@/hooks/useCurrencyDecimalsVersion';
import { chartColors } from '@/lib/chart-colors';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LabelList,
  Cell,
} from 'recharts';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useIsMobile } from '@/hooks/useIsMobile';
import { ChartDownloadButton } from '@/components/ui/ChartDownloadButton';
import { ChartCollapseButton } from '@/components/transactions/ChartCollapseControls';
import { CHART_GRID_PROPS, CHART_TOOLTIP_CLASS } from '@/lib/chart-style';


// When the largest bar is at least this many times taller than the smallest,
// the "auto" mode switches to a log scale so small bars remain visible.
const AUTO_LOG_RATIO = 50;

// Past this many bars on desktop, x-axis account names are rotated vertical
// so they stop overlapping each other along the axis.
const DESKTOP_VERTICAL_AXIS_THRESHOLD = 10;

// Cap vertical x-axis labels at this many characters so an extra-long account
// name can't eat the whole chart height.
const VERTICAL_LABEL_MAX_LEN = 15;

function truncateAccountName(name: string): string {
  return name.length > VERTICAL_LABEL_MAX_LEN
    ? `${name.slice(0, VERTICAL_LABEL_MAX_LEN)}...`
    : name;
}

// Recharts places an x-axis tick's anchor this far below the axis line:
// its default 6px tick size plus the axis' `tickMargin`.
const TICK_SIZE = 6;
// Gap between the axis line and the baseline of a zero-balance label.
const ZERO_LABEL_GAP = 4;

interface AccountTickProps {
  x?: number;
  y?: number;
  index?: number;
  payload?: { value?: string; index?: number };
  /** Per bar, the value label to draw on the axis when its bar cannot be. */
  zeroLabels?: ReadonlyArray<string | null>;
  tickMargin?: number;
}

// A zero balance has no bar on a log axis, and with no bar Recharts draws
// no value label either. Its "$0" is drawn from the tick instead, just
// above the axis line, so a paid-off account reads as zero, not as missing.
function ZeroBalanceLabel({
  index,
  payload,
  zeroLabels,
  tickMargin = 0,
}: AccountTickProps) {
  const label = zeroLabels?.[index ?? payload?.index ?? -1];
  if (!label) return null;
  return (
    <text
      data-testid="zero-balance-label"
      x={0}
      y={-(TICK_SIZE + tickMargin + ZERO_LABEL_GAP)}
      textAnchor="middle"
      fill={chartColors.axis}
      fontSize={11}
      fontWeight={500}
    >
      {label}
    </text>
  );
}

// Custom tick used when the x-axis is rotated vertical. textAnchor='start'
// combined with the 90deg rotation anchors the first character at the tick
// so the label's visual left edge sits flush with the x-axis line, rather
// than the label straddling the axis as the default centered tick does.
function VerticalAccountTick(props: AccountTickProps) {
  const { x, y, payload } = props;
  return (
    <g transform={`translate(${x ?? 0},${y ?? 0})`}>
      <ZeroBalanceLabel {...props} />
      <text
        textAnchor="start"
        fill={chartColors.axis}
        fontSize={12}
        transform="rotate(90)"
      >
        {truncateAccountName(String(payload?.value ?? ''))}
      </text>
    </g>
  );
}

// The horizontal tick, drawn by hand only while a zero balance needs its
// label on the axis; otherwise Recharts' default tick is used.
function HorizontalAccountTick(props: AccountTickProps) {
  const { x, y, payload } = props;
  return (
    <g transform={`translate(${x ?? 0},${y ?? 0})`}>
      <ZeroBalanceLabel {...props} />
      <text textAnchor="middle" dy="0.71em" fill={chartColors.axis} fontSize={12}>
        {String(payload?.value ?? '')}
      </text>
    </g>
  );
}

type ScaleMode = 'auto' | 'linear' | 'log';
type EffectiveScale = 'linear' | 'log';

interface AccountBalancesBarChartProps {
  data: Array<{ accountId: string; accountName: string; balance: number }>;
  isLoading: boolean;
  currencyCode?: string;
  onAccountClick?: (accountId: string) => void;
  /** Offer the header button that folds the chart away (the Transactions page). */
  onCollapse?: () => void;
}

interface ChartDataPoint {
  accountId: string;
  accountName: string;
  balance: number;
  absBalance: number;
}

function AccountBalanceTooltip({
  active,
  payload,
  formatValue,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartDataPoint }>;
  formatValue: (v: number) => string;
}) {
  if (active && payload?.[0]) {
    const data = payload[0].payload;
    return (
      <div className={CHART_TOOLTIP_CLASS}>
        <p className="font-medium text-gray-900 dark:text-gray-100 mb-1">
          {data.accountName}
        </p>
        <p
          className={`text-lg font-semibold ${
            gainLossColor(data.balance)
          }`}
        >
          {formatValue(data.balance)}
        </p>
      </div>
    );
  }
  return null;
}

export function AccountBalancesBarChart({
  data,
  isLoading,
  currencyCode,
  onAccountClick,
  onCollapse,
}: AccountBalancesBarChartProps) {
  const t = useTranslations('transactions');
  const chartTitle = t('charts.accountBalances.title');
  const { formatCurrency, formatCurrencyAxis, formatNumber } = useNumberFormat();
  const chartRef = useRef<HTMLDivElement>(null);
  const [scaleMode, setScaleMode] = useState<ScaleMode>('auto');
  const isMobile = useIsMobile();

  const formatValue = useCallback(
    (value: number) => formatCurrency(value, currencyCode),
    [formatCurrency, currencyCode],
  );

  const formatAxis = useCallback(
    (value: number) => formatCurrencyAxis(value, currencyCode),
    [formatCurrencyAxis, currencyCode],
  );

  const chartData = useMemo<ChartDataPoint[]>(() => {
    return data.map((d) => ({
      accountId: d.accountId,
      accountName: d.accountName,
      balance: d.balance,
      absBalance: Math.abs(d.balance),
    }));
  }, [data]);

  // A log scale is preferred whenever the largest bar dwarfs the smallest,
  // otherwise the small bars collapse to zero-height. The threshold is chosen
  // to leave similar-magnitude datasets alone.
  const autoPrefersLog = useMemo(() => {
    if (chartData.length < 2) return false;
    let max = 0;
    let min = Infinity;
    for (const d of chartData) {
      if (d.absBalance <= 0) continue;
      if (d.absBalance > max) max = d.absBalance;
      if (d.absBalance < min) min = d.absBalance;
    }
    if (min === Infinity || min <= 0) return false;
    return max / min >= AUTO_LOG_RATIO;
  }, [chartData]);

  const effectiveScale: EffectiveScale =
    scaleMode === 'auto' ? (autoPrefersLog ? 'log' : 'linear') : scaleMode;

  // A zero balance has no logarithm, so on a log axis its bar is left
  // undrawn (the account keeps its slot and label) instead of handing the
  // scale a value it cannot place.
  const plottedData = useMemo<Array<Omit<ChartDataPoint, 'absBalance'> & { absBalance: number | null }>>(
    () =>
      effectiveScale === 'log'
        ? chartData.map((d) => (d.absBalance > 0 ? d : { ...d, absBalance: null }))
        : chartData,
    [chartData, effectiveScale],
  );

  // The label each undrawn bar keeps on the axis; null where the bar is drawn.
  const zeroLabels = useMemo(
    () =>
      effectiveScale === 'log'
        ? chartData.map((d) => (d.absBalance > 0 ? null : formatValue(d.balance)))
        : null,
    [chartData, effectiveScale, formatValue],
  );
  const hasZeroLabels = zeroLabels?.some((l) => l !== null) ?? false;

  // Mobile always uses fully vertical labels (matching desktop's dense view);
  // desktop switches to vertical once the bar count crosses the crowding threshold.
  const verticalXAxis = isMobile || chartData.length > DESKTOP_VERTICAL_AXIS_THRESHOLD;

  // The registry fills after the first render, so the summary is recomputed
  // when a coin's places arrive.
  const registryVersion = useCurrencyDecimalsVersion();
  const summary = useMemo(() => {
    if (chartData.length === 0) return null;
    // The series is in the account's currency: sum and round at its places
    // (four for fiat, a coin's own up to eight), never at a fixed 10000 scale.
    const decimals = moneyDecimalsForCurrency(currencyCode);
    const total = sumMoney(
      chartData.map((d) => d.balance),
      decimals,
    );
    const avgBalance = roundMoney(total / chartData.length, decimals);
    return { total, avgBalance, accountsCount: chartData.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registryVersion re-reads the registry
  }, [chartData, currencyCode, registryVersion]);

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-700/50 p-3 sm:p-6 mb-6 min-h-[420px]">
        <div className="flex items-center justify-between mb-4 gap-2">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {chartTitle}
          </h3>
          {onCollapse && <ChartCollapseButton onCollapse={onCollapse} />}
        </div>
        <div className="h-72 flex items-center justify-center">
          <Skeleton className="w-full h-full" />
        </div>
      </div>
    );
  }

  if (chartData.length === 0) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-700/50 p-3 sm:p-6 mb-6 min-h-[420px]">
        <div className="flex items-center justify-between mb-4 gap-2">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {chartTitle}
          </h3>
          {onCollapse && <ChartCollapseButton onCollapse={onCollapse} />}
        </div>
        <div className="h-72 flex items-center justify-center text-gray-500 dark:text-gray-400">
          <p>{t('charts.accountBalances.noData')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-700/50 p-3 sm:p-6 mb-6 min-h-[420px]">
      <div className="flex items-center justify-between mb-4 gap-2">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {chartTitle}
        </h3>
        <div className="flex items-center gap-2">
          <div className="flex gap-1" role="group" aria-label={t('charts.accountBalances.scaleLabel')}>
            {(['auto', 'linear', 'log'] as const).map((mode) => {
              const isActive = scaleMode === mode;
              const label = t(`charts.accountBalances.${mode}`);
              const title = mode === 'auto' ? t('charts.accountBalances.autoTitle', { scale: effectiveScale }) : t('charts.accountBalances.scaleTitle', { label });
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setScaleMode(mode)}
                  aria-pressed={isActive}
                  title={title}
                  className={
                    isActive
                      ? 'px-2 py-1 text-xs rounded-md bg-blue-600 text-white transition-colors'
                      : 'px-2 py-1 text-xs rounded-md bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors'
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
          <ChartDownloadButton chartRef={chartRef} filename={chartTitle} />
          {onCollapse && <ChartCollapseButton onCollapse={onCollapse} />}
        </div>
      </div>

      {/* overflow-hidden: while the account-widget column animates the card's
          width, the recharts SVG keeps its last measured size until it
          re-measures, so clip it to the card instead of painting outside. */}
      <div
        ref={chartRef}
        className="h-72 overflow-hidden"
        style={{ minHeight: 288 }}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart
            data={plottedData}
            // No negative left margin: the Y axis sizes itself to its widest
            // label (`width="auto"`), and pulling the plot left of that clips
            // the start of every tick label against the card.
            margin={{ top: 20, right: isMobile ? 16 : 5, left: 0, bottom: 0 }}
            // Fire on clicks anywhere in the tooltip-highlighted column (not
            // just the bar rect). Prefer state.activeLabel -- which Recharts
            // sets to the active category whenever the cursor is in an
            // active column -- and fall back to activePayload for the direct
            // bar hit case.
            onClick={onAccountClick ? (state: any) => {
              const activeName: string | undefined = state?.activeLabel;
              const fromLabel = activeName
                ? chartData.find((d) => d.accountName === activeName)?.accountId
                : undefined;
              const accountId =
                fromLabel ?? state?.activePayload?.[0]?.payload?.accountId;
              if (accountId) onAccountClick(accountId);
            } : undefined}
            style={onAccountClick ? { cursor: 'pointer' } : undefined}
          >
            {/* The token carries its own dark override, so the dark-variant
                stroke class this used to need alongside it is gone. */}
            <CartesianGrid {...CHART_GRID_PROPS} />
            <XAxis
              dataKey="accountName"
              tick={
                verticalXAxis
                  ? <VerticalAccountTick zeroLabels={zeroLabels ?? undefined} tickMargin={8} />
                  : hasZeroLabels
                    ? <HorizontalAccountTick zeroLabels={zeroLabels ?? undefined} />
                    : { fill: chartColors.axis, fontSize: 12 }
              }
              tickLine={false}
              axisLine={{ stroke: chartColors.grid }}
              interval={0}
              angle={0}
              textAnchor="middle"
              tickMargin={verticalXAxis ? 8 : 0}
              height={verticalXAxis ? 120 : 30}
            />
            <YAxis
              tick={{ fill: chartColors.axis, fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={formatAxis}
              width="auto"
              scale={effectiveScale}
              domain={effectiveScale === 'log' ? ['auto', 'auto'] : undefined}
              allowDataOverflow={false}
            />
            <Tooltip
              content={<AccountBalanceTooltip formatValue={formatValue} />}
              // Keep the highlight rect visually present but transparent to
              // pointer events so clicks fall through to BarChart's onClick.
              cursor={{ fill: chartColors.grid, fillOpacity: 0.35, style: { pointerEvents: 'none' } }}
            />
            <Bar
              dataKey="absBalance"
              radius={[4, 4, 0, 0]}
              maxBarSize={50}
              onClick={onAccountClick ? (entry: any) => {
                // Recharts passes the data point as the first arg. With Cell
                // children the BarChart-level onClick can fail to populate
                // activePayload, so we read accountId straight off the bar.
                const accountId = entry?.accountId ?? entry?.payload?.accountId;
                if (accountId) onAccountClick(accountId);
              } : undefined}
            >
              {chartData.map((entry, index) => (
                <Cell
                  key={index}
                  // An asset and a debt are opposites, not degrees of one
                  // thing, so the sign is the subject here and keeps the
                  // income/expense pair -- themed, rather than literal.
                  fill={entry.balance >= 0 ? chartColors.income : chartColors.expense}
                />
              ))}
              {!isMobile && (
                <LabelList
                  dataKey="balance"
                  position="top"
                  formatter={(value: unknown) => formatValue(Number(value))}
                  style={{ fill: chartColors.axis, fontSize: 11, fontWeight: 500 }}
                />
              )}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Summary footer */}
      {summary && (
        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 grid grid-cols-3 gap-4 text-center">
          <div>
            <div className="text-sm text-gray-500 dark:text-gray-400">{t('charts.accountBalances.average')}</div>
            <div
              className={`font-semibold ${
                gainLossColor(summary.avgBalance)
              }`}
            >
              {formatValue(summary.avgBalance)}
            </div>
          </div>
          <div>
            <div className="text-sm text-gray-500 dark:text-gray-400">{t('charts.accountBalances.total')}</div>
            <div
              className={`font-semibold ${
                gainLossColor(summary.total)
              }`}
            >
              {formatValue(summary.total)}
            </div>
          </div>
          <div>
            <div className="text-sm text-gray-500 dark:text-gray-400">{t('charts.accountBalances.accounts')}</div>
            <div className="font-semibold text-gray-900 dark:text-gray-100">
              {formatNumber(summary.accountsCount, 0)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
