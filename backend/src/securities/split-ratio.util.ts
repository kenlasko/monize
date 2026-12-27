import { roundToDecimals } from "../common/round.util";
import { InvestmentAction } from "./entities/investment-transaction.entity";

/** Small denominators, probed in order for the most natural "N:M" reading. */
const PROBED_DENOMINATORS = [1, 2, 3, 4, 5, 6, 8, 10];

/** A side no small denominator makes whole is shown to four decimals. */
const RATIO_DISPLAY_DECIMALS = 4;

/**
 * A SPLIT row's stored ratio as "new:old": 5 -> "5:1", 0.5 -> "1:2",
 * 1.5 -> "3:2". The server's reading of the rule the client's
 * `frontend/src/lib/split-ratio.ts` holds (SSH-7), for text written here.
 * Null when the number is no ratio at all (not positive, or not finite).
 */
export function formatSplitRatio(ratio: number): string | null {
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  for (const denominator of PROBED_DENOMINATORS) {
    const numerator = Math.round(ratio * denominator);
    if (numerator > 0 && Math.abs(ratio * denominator - numerator) < 1e-6) {
      return `${numerator}:${denominator}`;
    }
  }
  const side = (shares: number) =>
    roundToDecimals(shares, RATIO_DISPLAY_DECIMALS);
  return ratio >= 1 ? `${side(ratio)}:1` : `1:${side(1 / ratio)}`;
}

/**
 * The line that states a trade's `quantity` in a confirmation: the ratio of a
 * SPLIT, the share count of every other action. A SPLIT quantity that is no
 * ratio is printed as it is, so the person sees what would be written.
 */
export function tradeQuantityLine(
  action: InvestmentAction,
  quantity: number,
): string {
  const ratio =
    action === InvestmentAction.SPLIT ? formatSplitRatio(quantity) : null;
  return ratio === null
    ? `Quantity: ${quantity}`
    : `Split ratio (new:old): ${ratio}`;
}
