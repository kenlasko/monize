import { EntityManager, In, Not } from "typeorm";
import { MONEY_SCALE, roundMoney, sumMoney } from "../common/round.util";
import { Budget } from "./entities/budget.entity";
import { BudgetPlanBasis, linePlanForMonth } from "./budget-month-plan.util";
import { BudgetPeriodCategory } from "./entities/budget-period-category.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";

/**
 * The allocation a period starting `periodStart` records for a line when it
 * opens: the line's plan for that month (`linePlanForMonth`, INV-BUDGET-007),
 * except an income-linked budget's rolling expense line, whose allocation is
 * derived from income at the close.
 */
export function openingLineBudgeted(
  budget: BudgetPlanBasis,
  line: Pick<BudgetCategory, "isIncome" | "rolloverType" | "amount"> &
    Partial<Pick<BudgetCategory, "monthAmounts">>,
  periodStart: string,
): number {
  if (
    budget.incomeLinked &&
    !line.isIncome &&
    line.rolloverType !== RolloverType.NONE
  ) {
    return 0;
  }
  // An income-linked expense line's amount is a percentage: no month amount
  // replaces it (docs/specs/budget-monthly-plan.md section 4). Otherwise the
  // month's share of the line's plan for the budget's type (#2710 M-14).
  return linePlanForMonth(budget, line, periodStart);
}

/** A period grants its line's allocation plus the signed carry received at opening. */
export function effectiveLineBudget(
  allocation: number,
  rolloverIn = 0,
): number {
  return rolloverIn === 0
    ? allocation
    : sumMoney([allocation, rolloverIn], MONEY_SCALE);
}

/** The carry posted at opening survives a later change to the line's outgoing rollover setting. */
export async function loadExpenseRolloverIn(
  manager: EntityManager,
  budget: Budget,
  periodStart: string,
): Promise<ReadonlyMap<string, number>> {
  const ids = (budget.categories ?? [])
    .filter((line) => !line.isIncome)
    .map((line) => line.id);
  if (!ids.length) return new Map();
  const rows = await manager.getRepository(BudgetPeriodCategory).find({
    select: { budgetCategoryId: true, rolloverIn: true },
    where: {
      budgetPeriod: { budgetId: budget.id, periodStart },
      budgetCategoryId: In(ids),
      rolloverIn: Not(0),
    },
  });
  return new Map(
    rows.map((row) => [row.budgetCategoryId, Number(row.rolloverIn)]),
  );
}

/**
 * Whether a line's carry expires at the close of the month starting
 * `periodStart` (`YYYY-MM-DD`): a QUARTERLY carry at the last month of a
 * calendar quarter, an ANNUAL carry at December (issue #2710, M-14). A
 * MONTHLY carry never expires; NONE carries nothing to expire.
 */
export function rolloverExpiresAtCloseOf(
  rolloverType: RolloverType,
  periodStart: string,
): boolean {
  const month = Number(periodStart.slice(5, 7));
  switch (rolloverType) {
    case RolloverType.QUARTERLY:
      return month % 3 === 0;
    case RolloverType.ANNUAL:
      return month === 12;
    default:
      return false;
  }
}

/**
 * The carry a line's period passes to the next month: what is left of its
 * effective budget, a shortfall included, held to the line's cap. MONTHLY
 * carries every month; QUARTERLY carries within a calendar quarter and expires
 * at its last month (March, June, September, December); ANNUAL carries within a
 * calendar year and expires at December's (issue #2710, M-14: before, both
 * carried every month as MONTHLY did).
 */
export function lineCarryOut(
  // income-flag-ok: budget_categories.is_income, the line's own direction.
  line: Pick<BudgetCategory, "isIncome" | "rolloverType" | "rolloverCap">,
  effectiveBudget: number,
  actualAmount: number,
  periodStart: string,
): number {
  if (
    line.rolloverType === RolloverType.NONE ||
    rolloverExpiresAtCloseOf(line.rolloverType, periodStart)
  ) {
    return 0;
  }
  const remaining = effectiveBudget - actualAmount;
  // Income lines retain their existing carry rule when receipts exceed the target.
  const carry = line.isIncome ? Math.max(0, remaining) : remaining;
  return roundMoney(
    line.rolloverCap == null
      ? carry
      : Math.min(carry, Number(line.rolloverCap)),
  );
}
