'use client';

import { useMemo } from 'react';
import { DonutCalloutChart, type DonutCalloutSlice } from '@/components/dashboard/DonutCalloutChart';
import type { CalloutLayoutOptions } from '@/components/dashboard/donut-callout-layout';
import { chartSeriesColor } from '@/lib/chart-colors';
import { CHART_TOOLTIP_CLASS } from '@/lib/chart-style';

export interface BreakdownSlice {
  key: string;
  label: string;
  count: number;
  bytes: number;
}

type DocumentsDonutSlice = DonutCalloutSlice & { slice: BreakdownSlice };

/**
 * Three breakdown cards share a row, so each is narrow for a callout chart:
 * the default 160px boxes leave the donut its 44px minimum. These labels are
 * short (a kind and "3 files, 4.0 kB"), so narrower boxes and shorter leader
 * lines give the donut the width instead; a longer label truncates and its
 * box's title carries it whole.
 */
export const DOCUMENTS_CALLOUT_OPTIONS: Partial<CalloutLayoutOptions> = {
  maxBoxWidth: 124,
  leaderGap: 16,
};

/**
 * A donut of one breakdown, each slice sized by its bytes and named in a
 * callout box with its count and size. Where the card is too narrow for the
 * boxes the shared chart falls back to its legend, which carries the same text.
 */
export default function DocumentsDonut({
  title,
  slices,
  countAndSize,
}: {
  /** The breakdown's heading, the accessible name of its list of labels. */
  title: string;
  slices: BreakdownSlice[];
  countAndSize: (slice: BreakdownSlice) => string;
}) {
  const calloutSlices = useMemo<DocumentsDonutSlice[]>(
    () =>
      slices.map((slice, index) => ({
        key: slice.key,
        name: slice.label,
        value: slice.bytes,
        color: chartSeriesColor(index),
        slice,
      })),
    [slices],
  );

  return (
    <DonutCalloutChart
      slices={calloutSlices}
      view="callouts"
      label={title}
      formatValue={(_, callout) => countAndSize(callout.slice)}
      legendColumnsClassName="grid-cols-1"
      layoutOptions={DOCUMENTS_CALLOUT_OPTIONS}
      renderTooltip={(callout) => (
        <div className={CHART_TOOLTIP_CLASS}>
          <p className="font-medium text-gray-900 dark:text-gray-100">{callout.name}</p>
          <p className="text-gray-600 dark:text-gray-400">{countAndSize(callout.slice)}</p>
        </div>
      )}
    />
  );
}
