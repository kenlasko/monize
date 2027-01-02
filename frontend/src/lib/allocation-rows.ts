import { foldAllocationSlices } from '@/components/investments/allocation-callout-slices';
import { chartColors, chartSeriesColor } from '@/lib/chart-colors';
import { sumMoney } from '@/lib/format';
import { collapseLookThrough, OTHER_SLICE_ID } from '@/lib/look-through-allocation';
import type { AllocationBreakdown, AllocationBreakdownSlice } from '@/types/investment';

/** One row of the Asset Allocation report: a slice, or the slices folded into Other. */
export interface AllocationRow {
  id: string;
  /** The slice's short name: a symbol where it has one. */
  label: string;
  /** The security's full name, where the label is its symbol. */
  detail: string | null;
  value: number;
  percentage: number;
  color: string;
  /** What the row opens to; null on Other, which opens to `smaller` and `unclassified`. */
  slice: AllocationBreakdownSlice | null;
  smaller: AllocationRow[];
  unclassified: AllocationBreakdownSlice | null;
}

interface RowLabels {
  slice: (slice: AllocationBreakdownSlice) => string;
  other: (count: number) => string;
}

/**
 * The breakdown as the report lists it: the slices the Investments chart draws,
 * folded by the same two functions, then one Other row holding the rest.
 */
export function allocationRows(breakdown: AllocationBreakdown, labels: RowLabels): AllocationRow[] {
  const { by, slices, unclassified } = breakdown;
  const otherColor = chartColors.axis;
  const drawn =
    by === 'security'
      ? foldAllocationSlices(
          slices.map((s) => ({
            sliceId: s.id,
            name: s.name,
            fullName: s.name,
            value: s.value,
            percentage: s.percentage,
            color: otherColor,
          })),
          { label: labels.other, color: otherColor },
        ).map((s) => ({ id: s.sliceId, value: s.value, percentage: s.percentage }))
      : collapseLookThrough(
          {
            items: slices.map((s) => ({ ...s, totalValue: s.value })),
            totalPortfolioValue: breakdown.totalPortfolioValue,
            knownSubtotal: breakdown.knownSubtotal,
            unclassifiedValue: unclassified?.value ?? 0,
            unclassifiedPercentage: unclassified?.percentage ?? 0,
          },
          OTHER_SLICE_ID,
        );

  const named = new Set(drawn.map((s) => s.id));
  const toRow = (slice: AllocationBreakdownSlice, color: string): AllocationRow => ({
    id: slice.id,
    label: slice.symbol ?? labels.slice(slice),
    detail: slice.symbol ? slice.name : null,
    value: slice.value,
    percentage: slice.percentage,
    color,
    slice,
    smaller: [],
    unclassified: null,
  });
  const rows = slices
    .filter((s) => named.has(s.id))
    .map((s, index) => toRow(s, s.key === 'cash' && by === 'security' ? otherColor : chartSeriesColor(index)));
  const smaller = slices.filter((s) => !named.has(s.id)).map((s) => toRow(s, otherColor));
  if (smaller.length === 0 && !unclassified) return rows;

  // The chart draws no Other worth nothing or less; the report still lists it.
  const other = drawn.find((s) => s.id === OTHER_SLICE_ID);
  const parts = [...smaller, ...(unclassified ? [unclassified] : [])];
  return [
    ...rows,
    {
      id: OTHER_SLICE_ID,
      label: labels.other(parts.length),
      detail: null,
      value: other?.value ?? sumMoney(parts.map((p) => p.value)),
      percentage: other?.percentage ?? sumMoney(parts.map((p) => p.percentage)),
      color: otherColor,
      slice: null,
      smaller,
      unclassified,
    },
  ];
}
