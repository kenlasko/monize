import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import {
  actionsWithBase as basesIn,
  OPTION_EVENT_ACTIONS,
} from "../securities/investment-replay.util";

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

/**
 * The actions a scheduled trade of its own refuses (issue #2975). An other
 * expense is its charge lines and has no figure a trade's form asks for; a
 * Brokerage line of a scheduled split takes one, because that line edits its
 * charges beside its amount (`EMBEDDED_INVESTMENT_SPLIT_ACTIONS` is the split
 * lines' own list). A stock option event is a record
 * of something that happened, not a payment that recurs. An option's expiry
 * (stock-options spec 7) closes whatever position is open on its own date, a
 * quantity only the ledger at that date knows; an exercise or an assignment is
 * two linked rows written together (section 6.3). A cost basis adjustment
 * corrects one position on one date and does not recur
 * (docs/specs/adjust-cost-basis.md). The schedule form offers none of them,
 * and a Money bill template naming one is not imported.
 */
export const UNSCHEDULABLE_ACTIONS: ReadonlySet<InvestmentAction> = new Set([
  InvestmentAction.MISC_EXPENSE,
  ...OPTION_EVENT_ACTIONS,
  InvestmentAction.EXPIRATION,
  InvestmentAction.EXERCISE,
  InvestmentAction.ASSIGNMENT,
  InvestmentAction.ADJUST_COST_BASIS,
]);
