/**
 * Localized labels for a budget's strategy and type. Each takes the `budgets`
 * namespace translator; an unrecognized value is shown as-is rather than
 * asking next-intl for a key that does not exist.
 */
type BudgetsTranslator = (key: string) => string;

const STRATEGIES = new Set(['FIXED', 'ROLLOVER', 'ZERO_BASED', 'FIFTY_THIRTY_TWENTY', 'BUCKET']);
const BUDGET_TYPES = new Set(['MONTHLY', 'ANNUAL', 'PAY_PERIOD']);

export function strategyLabel(t: BudgetsTranslator, strategy: string): string {
  return STRATEGIES.has(strategy) ? t(`form.strategyOptions.${strategy}`) : strategy;
}

export function strategyDescription(t: BudgetsTranslator, strategy: string): string {
  return STRATEGIES.has(strategy) ? t(`wizardStrategy.strategyDescriptions.${strategy}`) : '';
}

export function budgetTypeLabel(t: BudgetsTranslator, budgetType: string): string {
  return BUDGET_TYPES.has(budgetType) ? t(`wizardStrategy.budgetTypeOptions.${budgetType}`) : budgetType;
}
