import type { InvestmentTransaction, PositionBasisAt } from '@/types/investment';
import { FIAT_MONEY_DECIMALS, getDecimalPlacesForCurrency, roundMoney } from '@/lib/format';
import { isBasisAdjustment } from '@/lib/investment-actions';

/**
 * How an Adjust Cost Basis entry states its amount: the cost basis the
 * statement shows, or the signed change itself. Only the change is stored
 * (`docs/specs/adjust-cost-basis.md` section 1).
 */
export type BasisAdjustmentMode = 'target' | 'change';

/**
 * The smallest number of units that is still a position. Mirrors the backend's
 * `HOLDING_QUANTITY_EPSILON`.
 */
const HELD_UNITS_EPSILON = 0.00000001;

/**
 * How far below zero a rounded change may take an unrounded basis. Mirrors the
 * backend's `BASIS_ADJUSTMENT_TOLERANCE`.
 */
const BASIS_TOLERANCE = 0.0001;

/** Why the server would refuse the entry as it stands. */
export type BasisAdjustmentProblem =
  | 'noShares'
  | 'shortPosition'
  | 'basisUnknown'
  | 'noChange'
  | 'belowZero';

export interface BasisAdjustmentPreview {
  /** The cost basis just before the entry; null when it is unknown. */
  before: number | null;
  /** The signed change; null while nothing is typed, or when it cannot be worked out. */
  change: number | null;
  /** The cost basis with the entry applied; null when it is not known. */
  after: number | null;
  problem: BasisAdjustmentProblem | null;
}

/**
 * What an entry does to the position, worked out the way the server's
 * `resolveBasisAdjustmentWrite` does it: a statement's figure becomes the
 * difference from the basis at the entry's place, rounded to four decimals,
 * and no change at all when it is the basis the reader is shown (an averaged
 * basis carries fractions of a cent).
 * The server decides again when the entry is saved.
 */
export function previewBasisAdjustment(
  position: PositionBasisAt,
  stated: { mode: BasisAdjustmentMode; target?: number | null; change?: number | null },
): BasisAdjustmentPreview {
  const before = position.costBasis;
  const typed = (stated.mode === 'target' ? stated.target : stated.change) ?? null;
  const statedChange = stated.mode === 'change' ? typed : null;
  const none = { before, change: statedChange, after: null };
  if (position.quantity < -HELD_UNITS_EPSILON) return { ...none, problem: 'shortPosition' };
  if (position.quantity <= HELD_UNITS_EPSILON) return { ...none, problem: 'noShares' };
  if (before === null) return { ...none, problem: 'basisUnknown' };
  if (typed === null) return { ...none, problem: null };

  const shownPlaces = Math.min(getDecimalPlacesForCurrency(position.currencyCode), FIAT_MONEY_DECIMALS);
  const isShownBasis = stated.mode === 'target' && roundMoney(before, shownPlaces) === typed;
  const change = isShownBasis
    ? 0
    : roundMoney(stated.mode === 'target' ? typed - before : typed, FIAT_MONEY_DECIMALS);
  const after = roundMoney(before + change, FIAT_MONEY_DECIMALS);
  if (change === 0) return { before, change, after, problem: 'noChange' };
  if (after < -BASIS_TOLERANCE) return { before, change, after: null, problem: 'belowZero' };
  return { before, change, after: Math.max(0, after), problem: null };
}

/**
 * The amount that joined the cost basis through this row and moved no cash, in
 * the security's currency: an Adjust Cost Basis entry's signed change, or the
 * premium an exercise carried into its stock row (`carriesOptionBasis`, from
 * `useOptionLegOrigin`). `null` is unknown; `undefined` is a row that has none.
 */
export function rowBasisAdjustment(
  tx: Pick<InvestmentTransaction, 'action' | 'basisAdjustment'>,
  carriesOptionBasis = false,
): number | null | undefined {
  if (isBasisAdjustment(tx.action)) {
    return tx.basisAdjustment === null || tx.basisAdjustment === undefined
      ? null
      : Number(tx.basisAdjustment);
  }
  if (!carriesOptionBasis || tx.basisAdjustment === undefined) return undefined;
  return tx.basisAdjustment === null ? null : Number(tx.basisAdjustment);
}

/** An amount with its sign always written, so a decrease and an increase cannot be confused. */
export function signedAmount(
  amount: number,
  format: (amount: number) => string,
): string {
  return `${amount > 0 ? '+' : ''}${format(amount)}`;
}
