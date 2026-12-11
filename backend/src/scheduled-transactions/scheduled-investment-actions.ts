import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import { actionsWithBase as basesIn } from "../securities/investment-replay.util";

/**
 * Which investment fields a scheduled investment action requires, as data.
 *
 * These sets are read by both the schedule write path
 * (`ScheduledTransactionsService.validateInvestmentFields` / `postInvestment`)
 * and the effective-amount resolver (`ScheduledEffectiveAmountService`), which
 * derives what an occurrence would post today from the same fields. They live in
 * their own file so neither imports the other for them.
 *
 * Each is written over base actions and holds every action whose base is in
 * it, so a Money-vocabulary refinement (REDEEM, SHORT_SELL, BUY_TO_COVER,
 * MISC_INCOME, the CAPITAL_GAIN_* and REINVEST_* kinds) validates exactly as
 * its base action does and a new one cannot be left out.
 */
function actionsWithBase(
  bases: readonly InvestmentAction[],
): Set<InvestmentAction> {
  return new Set(basesIn(bases));
}

export const SECURITY_REQUIRED_ACTIONS = actionsWithBase([
  InvestmentAction.BUY,
  InvestmentAction.SELL,
  InvestmentAction.DIVIDEND,
  InvestmentAction.CAPITAL_GAIN,
  InvestmentAction.SPLIT,
  InvestmentAction.REINVEST,
  InvestmentAction.ADD_SHARES,
  InvestmentAction.REMOVE_SHARES,
  InvestmentAction.RETURN_OF_CAPITAL,
]);

export const QUANTITY_PRICE_ACTIONS = actionsWithBase([
  InvestmentAction.BUY,
  InvestmentAction.SELL,
  InvestmentAction.REINVEST,
]);

export const QUANTITY_ONLY_ACTIONS = actionsWithBase([
  InvestmentAction.ADD_SHARES,
  InvestmentAction.REMOVE_SHARES,
  InvestmentAction.SPLIT,
]);

export const AMOUNT_ONLY_ACTIONS = actionsWithBase([
  InvestmentAction.DIVIDEND,
  InvestmentAction.INTEREST,
  InvestmentAction.CAPITAL_GAIN,
  InvestmentAction.RETURN_OF_CAPITAL,
]);
