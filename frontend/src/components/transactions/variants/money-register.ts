import type { DensityLevel } from '@/hooks/useTableDensity';

/**
 * The Money register's cell inset, the same at both views: Microsoft Money's
 * rows sat flush against the grid, one line of text between two rules, with
 * no band of empty space above or below. The density preference picks the
 * view instead ("Top Line Only" or "All Details"), never the padding.
 */
export const MONEY_REGISTER_CELL = 'px-1.5 py-px';
export const MONEY_REGISTER_HEAD_CELL = 'px-1.5 py-0.5';

/**
 * Which Money view a stored density level is. Normal is "All Details";
 * Compact and Dense are both "Top Line Only", so a level chosen in another
 * style still lands on one of the two.
 */
export function moneyShowsAllDetails(density: DensityLevel): boolean {
  return density === 'normal';
}

/** The density level each Money view stores. */
export const MONEY_VIEW_DENSITY = { topLine: 'compact', allDetails: 'normal' } as const satisfies Record<
  string,
  DensityLevel
>;
