import { roundToDecimals, sumMoney } from '@/lib/format';
import { OTHER_SLICE_ID } from '@/lib/look-through-allocation';

/** One allocation slice as the chart draws it. */
export interface AllocationChartSlice {
  /** The slice's id in the Asset Allocation report, where it has one. */
  sliceId?: string;
  /** The short name: a symbol where the slice has one. */
  name: string;
  /** The full name, for the tooltip. */
  fullName: string;
  /** Market value, in the reporting currency. */
  value: number;
  /** Share of the allocation's total, 0-100. */
  percentage: number;
  color: string;
  currencyCode?: string;
}

/**
 * How many slices the callout view names before folding the rest into one.
 * The same ten the legend lists; with the folded slice that is six boxes a
 * column, which fits the Asset Allocation card from `sm` up.
 */
export const ALLOCATION_CALLOUT_NAMED = 10;

/** Decimal places a folded share keeps; the chart shows one. */
const PERCENT_DECIMALS = 4;

/**
 * The slices the callout view draws: the `named` largest as they are, in the
 * order given, and the rest folded into one `other` slice carrying their
 * summed value and share, so each slice keeps a box beside the donut and the
 * donut still adds up to the whole allocation. A tail of one slice is drawn
 * as itself: an "Other" standing for a single holding hides its name for
 * nothing.
 *
 * Only for a partition, where each holding's value is in exactly one slice
 * (the by-security view). The by-tag and by-key views count a holding under
 * every tag it carries, so a sum of their slices is not money anyone holds.
 */
export function foldAllocationSlices(
  slices: readonly AllocationChartSlice[],
  other: { label: (count: number) => string; color: string },
  named: number = ALLOCATION_CALLOUT_NAMED,
): AllocationChartSlice[] {
  if (slices.length <= named + 1) return [...slices];
  const keep = new Set(
    slices
      .map((slice, index) => ({ value: slice.value, index }))
      .sort((a, b) => b.value - a.value || a.index - b.index)
      .slice(0, named)
      .map(({ index }) => index),
  );
  const kept = slices.filter((_, index) => keep.has(index));
  const rest = slices.filter((_, index) => !keep.has(index));
  const label = other.label(rest.length);
  return [
    ...kept,
    {
      sliceId: OTHER_SLICE_ID,
      name: label,
      fullName: label,
      value: sumMoney(rest.map((s) => s.value)),
      percentage: roundToDecimals(
        rest.reduce((total, s) => total + s.percentage, 0),
        PERCENT_DECIMALS,
      ),
      color: other.color,
    },
  ];
}
