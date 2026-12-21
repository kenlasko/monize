import { InvestmentAction } from "./entities/investment-transaction.entity";
import { OptionRight } from "./entities/security.entity";
import { HOLDING_QUANTITY_EPSILON } from "./investment-replay.util";

/**
 * The exercise and the assignment of a traded option
 * (`docs/specs/stock-options.md` sections 6.3 and 7, SO-3), as pure functions
 * every fold reads, so the four basis folds cannot disagree about what an
 * `EXERCISE` or `ASSIGNMENT` relieved.
 */

/** What an `EXERCISE` or `ASSIGNMENT` does to an option position's basis. */
export interface ExerciseEffect {
  /**
   * The basis it relieved from a long (EXERCISE) or the credit it relieved
   * from a written position (ASSIGNMENT), unsigned. Nothing is realized: it
   * moves to the stock leg (`exerciseAdjustmentFor`).
   */
  relieved: number;
  /** `costBasis` after the row (a written position's is minus its credit). */
  costBasis: number;
  /**
   * False when the position did not hold every unit the row closes on the
   * side it closes (an EXERCISE of more than the long, an ASSIGNMENT of more
   * than the written position, or of the wrong side): the oversell check
   * refuses such a write, so only history that predates it can carry one, and
   * what the row relieved is then not the option's basis for those units.
   */
  complete: boolean;
}

/**
 * Close `units` of a position of `quantity` units whose total basis is
 * `costBasis`: an EXERCISE relieves a long's basis in proportion, an
 * ASSIGNMENT a written position's credit. The quantity itself still moves
 * through `applyActionToQuantity`; this is only the basis treatment.
 */
export function exercisePosition(
  quantity: number,
  costBasis: number,
  units: number,
  action: InvestmentAction | string,
): ExerciseEffect {
  const stated = Math.max(Number(units) || 0, 0);
  if (
    action === InvestmentAction.EXERCISE &&
    quantity > HOLDING_QUANTITY_EPSILON
  ) {
    const closed = Math.min(stated, quantity);
    const relieved = (costBasis * closed) / quantity;
    return {
      relieved,
      costBasis: costBasis - relieved,
      complete: closed >= stated - HOLDING_QUANTITY_EPSILON,
    };
  }
  if (
    action === InvestmentAction.ASSIGNMENT &&
    quantity < -HOLDING_QUANTITY_EPSILON
  ) {
    const closed = Math.min(stated, -quantity);
    const relieved = (-costBasis * closed) / -quantity;
    return {
      relieved,
      costBasis: costBasis + relieved,
      complete: closed >= stated - HOLDING_QUANTITY_EPSILON,
    };
  }
  return {
    relieved: 0,
    costBasis,
    complete: stated <= HOLDING_QUANTITY_EPSILON,
  };
}

/**
 * The stock leg an exercise or assignment writes on the underlying
 * (`docs/specs/stock-options.md` section 6.3): a long call exercised and a
 * written put assigned buy the stock; a long put exercised and a written call
 * assigned sell it.
 */
export function stockLegActionFor(
  action: InvestmentAction | string,
  right: OptionRight,
): InvestmentAction.BUY | InvestmentAction.SELL {
  const exercise = action === InvestmentAction.EXERCISE;
  const call = right === "CALL";
  return exercise === call ? InvestmentAction.BUY : InvestmentAction.SELL;
}

/**
 * The stock leg's `basis_adjustment` for what the option leg relieved
 * (section 6.3): plus the basis or credit on a call, minus it on a put. A
 * long call's basis raises the stock's cost; a long put's lowers the sale's
 * proceeds; a written call's credit raises the sale's proceeds; a written
 * put's lowers the stock's cost. `null` (unknown) stays unknown.
 */
export function exerciseAdjustmentFor(
  relieved: number | null,
  right: OptionRight,
): number | null {
  if (relieved === null) return null;
  return right === "CALL" ? relieved : -relieved;
}

/**
 * Whether the investment row aliased `alias` is not the stock leg of an
 * exercise or assignment, as a SQL predicate. That leg trades at the strike,
 * a contract term and not the market's price on its date, so it never stands
 * in for a quote (`MARKET_PRICED_TRADE_ACTIONS` readers). A stock leg is what
 * `isExerciseStockLeg` says: a BUY or SELL stored with `exercise_leg` and
 * still linked, the column deciding and never the link alone (an imported
 * BUY linked to its accrued-interest INTEREST is a quote). The BUY of an
 * employee option exercise is a stock leg too; the SELL of a same-day sale or
 * sell to cover (linked to an `OPTION_EXERCISE`) trades at the market and
 * stays a quote (`docs/specs/stock-options.md` section 8). Binds no
 * parameters; `alias` is a literal table alias from the caller's SQL.
 */
export function notExerciseStockLegSql(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(alias)) {
    throw new Error(`Invalid SQL alias: ${alias}`);
  }
  // includes VOID: what a row is does not depend on its partner's status.
  return `NOT (${alias}.exercise_leg
      AND ${alias}.linked_transaction_id IS NOT NULL
      AND ${alias}.action IN ('BUY', 'SELL')
      AND NOT (${alias}.action = 'SELL' AND EXISTS (
            SELECT 1 FROM investment_transactions exo_leg
             WHERE exo_leg.id = ${alias}.linked_transaction_id
               AND exo_leg.action = 'OPTION_EXERCISE')))`;
}
