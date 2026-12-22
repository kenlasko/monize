'use client';

import type { ReactNode } from 'react';
import { ArrowDownIcon, ArrowUpIcon } from '@heroicons/react/20/solid';
import { MoneyFigure } from '@/components/ui/MoneyFigure';
import { renderForStyle, useUiStyle, type StyleVariants } from '@/hooks/useUiStyle';

/**
 * What the portfolio summary's headline shows, worked out once by
 * `PortfolioSummaryCard`. A style's variant only lays it out; it never reads
 * the summary or derives a figure.
 */
export interface PortfolioHeadlineViewProps {
  /** "Total Portfolio Value", or the subtotal's own name when it is one. */
  label: string;
  amount: number;
  /** The account's own currency, set only for a single foreign account. */
  foreignCurrency: string | null;
  /** The standard string, currency code included, as the page has always printed it. */
  valueText: string;
  /** The default-currency approximation line, when there is one. */
  approx: string | null;
  /** The gain over the holdings, already a partial's marker where it is one. */
  gain: {
    /** "Gain/Loss": Pebble says it to a screen reader only, as the pill's caption. */
    label: string;
    direction: 'up' | 'down' | 'flat';
    text: ReactNode;
  };
  /**
   * The portfolio's value over time, drawn behind the headline by the styles
   * that set it as a block of its own (Folio, Pebble). Standard prints a plain
   * figure and leaves it out, so its request is never made there.
   */
  backdrop?: ReactNode;
  /**
   * The value chart, set beside the figures by Pebble alone, as the dashboard
   * hero's Pebble block sets it. The other styles leave it out, so its request
   * is never made there.
   */
  chart?: ReactNode;
}

export function PortfolioHeadlineStandard({ label, valueText, approx }: PortfolioHeadlineViewProps) {
  return (
    <div>
      <div className="text-sm text-gray-500 dark:text-gray-400">{label}</div>
      <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">{valueText}</div>
      {approx !== null && (
        <div className="text-xs text-gray-400 dark:text-gray-500">{approx}</div>
      )}
    </div>
  );
}

/** The statement figure: small capitals over a serif total with a raised symbol. */
export function PortfolioHeadlineFolio({
  label,
  amount,
  foreignCurrency,
  approx,
  backdrop,
}: PortfolioHeadlineViewProps) {
  return (
    <div className="ui-sum-headline relative isolate" data-testid="portfolio-headline">
      {backdrop}
      <div className="relative">
        <div className="ui-figure-label">{label}</div>
        <div className="mt-1 text-4xl text-gray-900 dark:text-gray-100">
          <MoneyFigure amount={amount} currencyCode={foreignCurrency ?? undefined} display />
          {foreignCurrency && (
            <span className="ml-2 text-base text-gray-500 dark:text-gray-400">{foreignCurrency}</span>
          )}
        </div>
        {approx !== null && (
          <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{approx}</div>
        )}
      </div>
    </div>
  );
}

/**
 * The ink block: the value set huge, the gain over the holdings as a pill
 * whose caption is said to a screen reader only, and the value chart beside
 * them where the screen passes one.
 */
export function PortfolioHeadlinePebble({
  label,
  amount,
  foreignCurrency,
  approx,
  gain,
  backdrop,
  chart,
}: PortfolioHeadlineViewProps) {
  const tone =
    gain.direction === 'up'
      ? 'bg-green-400/15 text-green-400'
      : gain.direction === 'down'
        ? 'bg-red-400/15 text-red-400'
        : 'bg-gray-400/15 text-gray-400';
  // The words keep a halo of the block where the backdrop's line runs through them.
  const figures = (
    <div className="ui-backdrop-legible relative">
      <div className="ui-figure-label">{label}</div>
      <div className="mt-1.5 text-5xl font-bold text-gray-900 dark:text-gray-50 sm:text-6xl">
        <MoneyFigure amount={amount} currencyCode={foreignCurrency ?? undefined} display />
        {foreignCurrency && (
          <span className="ml-2 text-lg font-semibold text-gray-500 dark:text-gray-400">
            {foreignCurrency}
          </span>
        )}
      </div>
      {/* The pill's tint is laid on the block's own surface, so the line
          behind never shows through it. Its caption is for a screen reader
          only: the pill says what it is by its sign and colour. */}
      <div className="mt-3.5">
        <span className="inline-flex rounded-full bg-(--ui-backdrop-surface)">
          <span
            data-testid="portfolio-headline-pill"
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 font-semibold ${tone}`}
          >
            <span className="sr-only">{gain.label} </span>
            {gain.direction === 'up' && <ArrowUpIcon className="h-3.5 w-3.5" aria-hidden="true" />}
            {gain.direction === 'down' && <ArrowDownIcon className="h-3.5 w-3.5" aria-hidden="true" />}
            {gain.text}
          </span>
        </span>
      </div>
      {approx !== null && (
        <div className="mt-2 text-xs text-gray-500 dark:text-gray-400">{approx}</div>
      )}
    </div>
  );
  return (
    <div
      className="ui-invert ui-ink-block ui-backdrop-host ui-sum-headline relative isolate mb-1"
      data-testid="portfolio-headline"
    >
      {backdrop}
      {chart ? (
        // The dashboard hero's own split (`PortfolioHeroPebble`): the chart
        // fills a column as tall as the figures, never under its minimum, and
        // wraps below them where the two do not fit side by side.
        <div className="flex flex-wrap gap-x-10 gap-y-7">
          <div className="min-w-0 flex-[1_1_22rem]">{figures}</div>
          <div className="flex min-w-0 flex-[1_1_18rem] flex-col" data-testid="portfolio-headline-chart">
            <div className="relative min-h-64 w-full flex-1">
              <div className="absolute inset-0">{chart}</div>
            </div>
          </div>
        </div>
      ) : (
        figures
      )}
    </div>
  );
}

const VARIANTS: StyleVariants<PortfolioHeadlineViewProps> = {
  standard: PortfolioHeadlineStandard,
  folio: PortfolioHeadlineFolio,
  pebble: PortfolioHeadlinePebble,
};

export function PortfolioHeadline(props: PortfolioHeadlineViewProps) {
  return renderForStyle(useUiStyle(), VARIANTS, props);
}
