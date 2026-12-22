'use client';

import { useMemo } from 'react';
import { ValueBackdrop } from '@/components/ui/ValueBackdrop';
import { usePortfolioHistorySeries } from './usePortfolioHistorySeries';

interface PortfolioValueBackdropProps {
  /** The accounts the page selected; empty is every investment account. */
  accountIds: string[];
  /**
   * A single foreign account's own currency, so the shape follows the figure
   * printed over it; null is the reporting currency.
   */
  displayCurrency?: string | null;
  /**
   * Bumped by the page after a write or a price refresh, so the shape is asked
   * again with the values the headline over it now shows.
   */
  refreshKey?: number;
}

/**
 * The portfolio's value over its whole history, drawn faintly behind the
 * Total Portfolio Value headline of the Folio and Pebble styles. It plots the
 * series the Portfolio Value over Time chart plots with All selected -- the
 * securities alone, sampled at each month's end and closing on today
 * (`usePortfolioHistorySeries`) -- so the two shapes cannot differ. It is
 * drawn by `ValueBackdrop`, as the Accounts page's net worth history is.
 *
 * Nothing is drawn until the series for the current selection has answered, so
 * a change of accounts never leaves the previous selection's shape behind the
 * new total; a reload for the same selection keeps the shape on screen until
 * the new one lands. A failed request draws nothing: the chart below says why.
 */
export function PortfolioValueBackdrop({
  accountIds,
  displayCurrency = null,
  refreshKey = 0,
}: PortfolioValueBackdropProps) {
  const { points } = usePortfolioHistorySeries({ accountIds, displayCurrency, refreshKey });
  const values = useMemo(() => (points ?? []).map((p) => p.value), [points]);

  return <ValueBackdrop values={values} testId="portfolio-value-backdrop" />;
}
