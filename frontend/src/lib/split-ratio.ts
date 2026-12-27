import { roundToDecimals } from '@/lib/format';
import type { InvestmentAction } from '@/types/investment';

/**
 * What a stored split ratio is, and how a reader sees it.
 *
 * A SPLIT row keeps its ratio (new shares per old share) in `quantity`, the
 * column every other action keeps a share count in. Any positive number there
 * is applied to the holding by the share replay, so any positive number is
 * shown: a surface that hid the ones it found unlikely left a 5:1 split
 * multiplying the shares by five while the register printed a dash.
 */
export function storedSplitRatio(
  quantity: number | string | null | undefined,
): number | null {
  if (quantity === null || quantity === undefined || quantity === '') return null;
  const ratio = Number(quantity);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

/** Small denominators, probed in order for the most natural "N:M" reading. */
const PROBED_DENOMINATORS = [1, 2, 3, 4, 5, 6, 8, 10];

/** A side no small denominator makes whole is shown to four decimals. */
const RATIO_DISPLAY_DECIMALS = 4;

/**
 * The ratio as "new:old": 2 -> "2:1", 0.5 -> "1:2", 1.5 -> "3:2", 20 -> "20:1".
 * "-" only when the row carries no ratio at all (nothing stored, or not a
 * positive number). `formatShares` is the reader's number format, from
 * `useNumberFormat()`.
 */
export function formatSplitRatio(
  quantity: number | string | null | undefined,
  formatShares: (shares: number) => string,
): string {
  const ratio = storedSplitRatio(quantity);
  if (ratio === null) return '-';
  for (const denominator of PROBED_DENOMINATORS) {
    const numerator = Math.round(ratio * denominator);
    if (numerator > 0 && Math.abs(ratio * denominator - numerator) < 1e-6) {
      return `${formatShares(numerator)}:${formatShares(denominator)}`;
    }
  }
  const side = (shares: number) => formatShares(roundToDecimals(shares, RATIO_DISPLAY_DECIMALS));
  return ratio >= 1 ? `${side(ratio)}:${side(1)}` : `${side(1)}:${side(1 / ratio)}`;
}

/**
 * The text of a trade row's quantity column: the ratio of a SPLIT, the share
 * count of every other action, "-" when the row stores neither.
 */
export function tradeQuantityText(
  action: InvestmentAction | null | undefined,
  quantity: number | string | null | undefined,
  formatShares: (shares: number) => string,
): string {
  if (action === 'SPLIT') return formatSplitRatio(quantity, formatShares);
  return quantity === null || quantity === undefined ? '-' : formatShares(Number(quantity));
}
