'use client';

import { createContext, type MouseEvent, type ReactNode, useContext, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { ArrowDownIcon, ArrowUpIcon, EyeIcon, EyeSlashIcon } from '@heroicons/react/20/solid';
import { useHeroMaskStore } from '@/store/heroMaskStore';
import { chartColors } from '@/lib/chart-colors';
import { CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useIsBelowDesktop } from '@/hooks/useIsMobile';
import { useCollapsingHeaderTitle } from '@/hooks/useCollapsingHeaderTitle';
import type { CollapsedHeaderTitle } from '@/store/mobileChromeStore';
import { ChartActiveDot } from '@/components/ui/ChartActiveDot';
import { ChartAreaGradient } from '@/components/ui/ChartAreaGradient';
import {
  ChartFlagShadowFilter,
  computeMinMaxFlagIndices,
  computeTightYAxisDomain,
  renderMinMaxFlagDots,
} from '@/components/investments/portfolio-chart-utils';

/**
 * The pieces both dashboard hero sets are drawn from, so net worth and the
 * portfolio read as one surface: the layout of the figures with the chart
 * beside them, its loading state, the area chart with its dismissable high/low
 * bubbles, and the figure pill. The greeting above them is `DashboardHero`'s,
 * so it stays still while the sets slide.
 */

// Below `lg` the figures stack above the chart, so `gap-y-1` and the chart's
// reduced top margin (`HeroAreaChart`) keep that seam tight.
// Beside the chart, the figures take the width they need, never less than the
// greeting row above them, and the chart takes the rest, rising past that row
// to the top of the hero. `DashboardHero` measures the row into the variables.
const FIGURES_COLUMN_CLASS = 'lg:flex-shrink-0 lg:min-w-[var(--hero-figures-min,0px)]';
const CHART_COLUMN_CLASS = 'h-48 w-full lg:flex-1 lg:min-w-0 lg:-mt-[var(--hero-head-h,0px)]';

const LAYOUT_CLASS = 'flex flex-col lg:flex-row gap-x-10 gap-y-1 lg:gap-y-4 lg:items-start';

// The high/low bubbles sit beside their dot and are 22px tall, so they rise 11px
// above a point at the top of the plot; stacked, the margin only has to clear that.
const CHART_TOP_MARGIN_STACKED = 12;
const CHART_TOP_MARGIN_BESIDE = 36;

/**
 * Whether the set around a component is the one on screen. The other set stays
 * mounted beside it on the hero's track, and only the one showing may hand its
 * headline to the app header.
 */
export const HeroPanelActiveContext = createContext(true);

export function HeroLayout({
  label,
  figures,
  chart,
}: {
  /** The section's accessible name. */
  label: string;
  figures: ReactNode;
  chart: ReactNode;
}) {
  return (
    <section aria-label={label} data-testid="dashboard-hero" className={LAYOUT_CLASS}>
      <div className={`flex flex-col gap-2 ${FIGURES_COLUMN_CLASS}`}>{figures}</div>
      <div className={CHART_COLUMN_CLASS} data-testid="dashboard-hero-chart">
        {chart}
      </div>
    </section>
  );
}

export function HeroSkeleton({ label }: { label: string }) {
  return (
    <section aria-busy="true" aria-label={label} className={LAYOUT_CLASS}>
      <div className={FIGURES_COLUMN_CLASS}>
        <div className="animate-pulse skeleton-shimmer space-y-3 w-full max-w-md">
          <div className="h-3 w-24 rounded bg-gray-200 dark:bg-gray-700" />
          <div className="h-12 w-72 rounded bg-gray-200 dark:bg-gray-700" />
          <div className="h-4 w-80 rounded bg-gray-200 dark:bg-gray-700" />
        </div>
      </div>
      <div className={`animate-pulse skeleton-shimmer rounded-lg bg-gray-200/60 dark:bg-gray-700/60 ${CHART_COLUMN_CLASS}`} />
    </section>
  );
}

/**
 * The place of one figure still on its way, in a hero that is otherwise drawn:
 * it keeps the row from shifting when the figure lands.
 */
export function HeroFigureSkeleton({ width = 'w-28' }: { width?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="dashboard-hero-figure-skeleton"
      className={`inline-block h-4 ${width} rounded align-middle animate-pulse skeleton-shimmer bg-gray-200 dark:bg-gray-700`}
    />
  );
}

/** The chart's place while its series is on the way; fills `HeroLayout`'s slot. */
export function HeroChartSkeleton() {
  return (
    <div
      aria-hidden="true"
      data-testid="dashboard-hero-chart-skeleton"
      className="animate-pulse skeleton-shimmer h-full w-full rounded-lg bg-gray-200/60 dark:bg-gray-700/60"
    />
  );
}

/** One line in the set's place: a failed load, an empty scope. */
export function HeroMessage({ children }: { children: ReactNode }) {
  return <p className="text-sm text-gray-500 dark:text-gray-400">{children}</p>;
}

/** The small caps caption over the headline figure. */
export function HeroCaption({ children }: { children: ReactNode }) {
  return (
    <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-gray-500 dark:text-gray-400">
      {children}
    </div>
  );
}

/** What stands in a figure's place while the hero's amounts are hidden. */
export const HERO_FIGURE_MASK = '\u2022\u2022\u2022\u2022\u2022\u2022';

/**
 * One figure of the hero, masked while the eye hides them. Every amount and
 * return around the headline goes through this, in every style, along with the
 * marker and the reason a figure carries; the headline masks itself because it
 * is also what the eye and a tap act on.
 */
export function HeroFigure({ children }: { children: ReactNode }) {
  const t = useTranslations('dashboard');
  const hidden = useHeroMaskStore((s) => s.hidden);
  if (!hidden) return children;
  return (
    <span data-testid="dashboard-hero-figure-mask">
      <span aria-hidden="true">{HERO_FIGURE_MASK}</span>
      <span className="sr-only">{t('hero.amountHidden')}</span>
    </span>
  );
}

/**
 * A tap on the revealed figure masks it again, unless it landed on a control
 * inside it (the partial-total marker's info button) or outside it in the DOM:
 * the marker's popover is portalled to the body, but React still bubbles its
 * clicks through here.
 */
function tapOwnedElsewhere(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target as Node;
  if (!event.currentTarget.contains(target)) return true;
  const control = (target instanceof Element ? target : target.parentElement)?.closest('button, a');
  return control != null && event.currentTarget.contains(control);
}

/**
 * The hero's headline figure, with the eye beside it that hides or shows it.
 * Hidden or shown is this browser's (`useHeroMaskStore`), one flag for every
 * amount in both sets (`HeroFigure`, the charts); a tap on the figure or its
 * mask does what the eye does.
 */
export function HeroHeadline({
  negative,
  collapsed,
  sizeClass = 'text-4xl sm:text-5xl font-extrabold tracking-tight',
  children,
}: {
  negative: boolean;
  /** What the app header shows once this figure scrolls away. */
  collapsed: CollapsedHeaderTitle;
  /** The figure's size and weight; a UI style's variant sets its own. */
  sizeClass?: string;
  children: ReactNode;
}) {
  const t = useTranslations('dashboard');
  const active = useContext(HeroPanelActiveContext);
  const masked = useHeroMaskStore((s) => s.hidden);
  const setHidden = useHeroMaskStore((s) => s.setHidden);
  // The header repeats the figure, so it repeats the mask too, without the
  // change beside it; the partial marker would say something about a figure the
  // reader has not opened.
  const offered = masked
    ? { ...collapsed, figure: HERO_FIGURE_MASK, figurePartial: false, change: undefined }
    : collapsed;
  const ref = useCollapsingHeaderTitle<HTMLDivElement>(active ? offered : null);

  const hideOnTap = (event: MouseEvent<HTMLElement>) => {
    if (tapOwnedElsewhere(event)) return;
    setHidden(true);
  };

  // The figure itself is a tap target too, but the eye is the control a
  // keyboard or a screen reader uses. Not a button around the figure: the
  // marker's info button sits inside it.
  const figure = masked ? (
    <span onClick={() => setHidden(false)} className="cursor-pointer" data-testid="dashboard-hero-mask">
      <span aria-hidden="true">{HERO_FIGURE_MASK}</span>
    </span>
  ) : (
    <span onClick={hideOnTap} className="cursor-pointer" data-testid="dashboard-hero-revealed">
      {children}
    </span>
  );
  const EyeGlyph = masked ? EyeIcon : EyeSlashIcon;

  return (
    <div
      ref={ref}
      data-testid="dashboard-hero-headline"
      className={`${sizeClass} leading-none ${
        // Masked, no red: the colour alone would say the figure is negative.
        negative && !masked ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-50'
      }`}
    >
      <span className="inline-flex items-center gap-2">
        {figure}
        <button
          type="button"
          onClick={() => setHidden(!masked)}
          aria-label={t(masked ? 'hero.showAmounts' : 'hero.hideAmounts')}
          title={t(masked ? 'hero.showAmounts' : 'hero.hideAmounts')}
          data-testid="dashboard-hero-eye"
          className="flex-shrink-0 rounded-md p-1 text-gray-400 transition-colors hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 motion-reduce:transition-none dark:text-gray-500 dark:hover:text-gray-300"
        >
          <EyeGlyph className="h-5 w-5" aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}

export const heroStrong = (chunks: ReactNode) => (
  <span className="font-semibold text-gray-900 dark:text-gray-100">{chunks}</span>
);

/** The line of smaller figures under the headline. */
export function HeroSubFigures({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-500 dark:text-gray-400">
      {children}
    </div>
  );
}

/**
 * A signed figure beside the headline: green rising, red falling, the arrow
 * decoration only (the caller's text says the direction, or the sign does).
 * Hidden, neither the arrow nor the colour is left to say it.
 */
export function HeroPill({ up, children }: { up: boolean; children: ReactNode }) {
  const hidden = useHeroMaskStore((s) => s.hidden);
  if (hidden) {
    return (
      <HeroPillUnknown>
        <HeroFigure>{children}</HeroFigure>
      </HeroPillUnknown>
    );
  }
  return (
    <span
      data-testid="dashboard-hero-pill"
      data-direction={up ? 'up' : 'down'}
      className={`ui-hero-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold ${
        up
          ? 'bg-green-500/10 text-green-700 dark:text-green-400'
          : 'bg-red-500/10 text-red-700 dark:text-red-400'
      }`}
    >
      {up ? (
        <ArrowUpIcon className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <ArrowDownIcon className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {children}
    </span>
  );
}

/** A figure the server withheld, in the pill's place: no colour, the cause. */
export function HeroPillUnknown({ children }: { children: ReactNode }) {
  return (
    <span data-testid="dashboard-hero-pill" className="text-sm text-gray-500 dark:text-gray-400">
      {children}
    </span>
  );
}

export interface HeroChartPoint {
  key: string;
  /** `null` where the value is not known: drawn as a gap, never a dip. */
  value: number | null;
}

function HeroTooltip({
  active,
  payload,
  formatValue,
  formatKey,
}: {
  active?: boolean;
  payload?: Array<{ payload: HeroChartPoint }>;
  formatValue: (v: number) => string;
  formatKey: (key: string) => string;
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  if (point.value === null) return null;
  return (
    <div className={CHART_TOOLTIP_CLASS}>
      <p className="text-xs text-gray-500 dark:text-gray-400">{formatKey(point.key)}</p>
      <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatValue(point.value)}</p>
    </div>
  );
}

/**
 * The hero's area chart, its highest and lowest points carrying the forecast
 * chart's dismissable bubbles. A dismissal is keyed by the value it marked, so
 * a new extreme (another window, a new point) shows its bubble again; it is not
 * persisted. Values are plotted as given, never rounded to whole units.
 * `hideAmounts` leaves the line and its dates, and nothing that reads a value:
 * no bubbles, no tooltip.
 */
export function HeroAreaChart({
  points,
  currency,
  gradientId,
  formatTick,
  formatTooltipKey,
  hideAmounts = false,
}: {
  points: HeroChartPoint[];
  currency: string;
  gradientId: string;
  formatTick: (key: string) => string;
  formatTooltipKey: (key: string) => string;
  /** The dashboard hero's eye; the investment account page's chart has none. */
  hideAmounts?: boolean;
}) {
  const tc = useTranslations('common');
  const { formatCurrency, formatCurrencyAxis, formatCurrencyFlag } = useNumberFormat();
  const isStacked = useIsBelowDesktop();
  const [dismissedHigh, setDismissedHigh] = useState<number | null>(null);
  const [dismissedLow, setDismissedLow] = useState<number | null>(null);
  const flags = useMemo(
    () => computeMinMaxFlagIndices(points.map((p) => p.value ?? Number.NaN)),
    [points],
  );
  const highValue = flags.show ? points[flags.maxIndex].value : null;
  const lowValue = flags.show ? points[flags.minIndex].value : null;
  const yDomain = useMemo(
    () => computeTightYAxisDomain(points.flatMap((p) => (p.value === null ? [] : [p.value]))),
    [points],
  );

  const renderFlagDots = (props: { cx?: number; cy?: number; index?: number }) =>
    renderMinMaxFlagDots({
      cx: props.cx,
      cy: props.cy,
      index: props.index,
      flags,
      pointCount: points.length,
      highColor: chartColors.income,
      lowColor: chartColors.expense,
      highLabel: highValue !== null ? formatCurrencyFlag(highValue, currency) : '',
      lowLabel: lowValue !== null ? formatCurrencyFlag(lowValue, currency) : '',
      highDismissed: highValue !== null && highValue === dismissedHigh,
      lowDismissed: lowValue !== null && lowValue === dismissedLow,
      onDismissHigh: () => setDismissedHigh(highValue),
      onDismissLow: () => setDismissedLow(lowValue),
      dismissLabel: tc('chartFlag.dismiss'),
    });

  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart
        data={points}
        margin={{
          top: isStacked ? CHART_TOP_MARGIN_STACKED : CHART_TOP_MARGIN_BESIDE,
          right: 8,
          left: 8,
          bottom: 0,
        }}
      >
        <defs>
          <ChartAreaGradient id={gradientId} color={chartColors.primary} />
        </defs>
        <ChartFlagShadowFilter />
        <XAxis
          dataKey="key"
          tick={{ fill: chartColors.axis, fontSize: 11 }}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={32}
          tickFormatter={formatTick}
        />
        <YAxis hide domain={yDomain} tickFormatter={(v: number) => formatCurrencyAxis(v, currency)} />
        {!hideAmounts && (
          <Tooltip
            content={
              <HeroTooltip
                formatValue={(v) => formatCurrency(v, currency)}
                formatKey={formatTooltipKey}
              />
            }
            cursor={{ stroke: chartColors.grid, strokeDasharray: '3 4' }}
          />
        )}
        <Area
          type="monotone"
          dataKey="value"
          stroke={chartColors.primary}
          strokeWidth={2.25}
          fill={`url(#${gradientId})`}
          dot={hideAmounts ? false : renderFlagDots}
          activeDot={ChartActiveDot}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
