import { moneyDecimalsForCurrency, roundMoney } from '@/lib/format';
import type { ApplyBudgetCategoryData, BudgetType } from '@/types/budget';

/**
 * The wizard's figures are monthly (the analysis suggests a month's amount),
 * while a budget line's `amount` is per budget period: the server plans a
 * month's share of it (`monthShareOfBudgetAmount`, issue #2710 M-14). An
 * annual budget therefore saves twelve months of each money amount. The
 * wizard sets no pay frequency, so a pay-period budget is one period a month
 * and saves the amount as it is. An income-linked budget's expense line is a
 * percentage of income and is never scaled.
 */
export function monthlyToPeriodAmount(
  amount: number,
  budgetType: BudgetType,
  currencyCode: string,
): number {
  return budgetType === 'ANNUAL'
    ? roundMoney(amount * 12, moneyDecimalsForCurrency(currencyCode))
    : amount;
}

/** A wizard line as the request sends it, its money amount per budget period. */
export function wizardLineForBudgetType(
  line: ApplyBudgetCategoryData,
  budgetType: BudgetType,
  incomeLinked: boolean,
  currencyCode: string,
): ApplyBudgetCategoryData {
  if (incomeLinked && !line.isIncome) return line;
  const amount = monthlyToPeriodAmount(line.amount, budgetType, currencyCode);
  return amount === line.amount ? line : { ...line, amount };
}
