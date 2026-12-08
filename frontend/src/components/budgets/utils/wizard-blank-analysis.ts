import { isIncomeCategory } from '@/lib/category-type';
import { buildCategoryLabelMap } from '@/lib/categoryUtils';
import { LIABILITY_ACCOUNT_TYPES, type Account } from '@/types/account';
import type { Category } from '@/types/category';
import type {
  CategoryAnalysis,
  GenerateBudgetResponse,
  TransferAnalysis,
} from '@/types/budget';
import { compareCategoryPaths } from './wizard-table-sort';

/**
 * The statistics a line carries when no history was read. They are never
 * shown: the Categories step hides the history column and the profile switch
 * while the analysis was skipped (issue #2911), and a ticked line starts at
 * zero for the person to type over.
 */
const NO_HISTORY = {
  average: 0,
  median: 0,
  p25: 0,
  p75: 0,
  min: 0,
  max: 0,
  stdDev: 0,
  monthlyAmounts: [] as number[],
  monthlyOccurrences: 0,
  isFixed: false,
  seasonalMonths: [] as number[],
  suggested: 0,
};

/**
 * An account a transfer line can name: open, not an investment's holdings
 * side (its cash side takes the transfers) and not one the app manages itself.
 */
function isTransferLineAccount(account: Account): boolean {
  return (
    !account.isClosed &&
    account.accountSubType !== 'INVESTMENT_BROKERAGE' &&
    !account.managedPurpose
  );
}

/**
 * The wizard's line list when the person skips the spending analysis: every
 * category they have and every open account, in name order, with no history.
 * Every such account can take an outgoing transfer line; only the ones that
 * hold money are offered under Transfers In.
 * It has the analysis response's shape so the later steps read one source.
 */
export function blankWizardAnalysis(
  categories: readonly Category[],
  accounts: readonly Account[],
  today: string,
): GenerateBudgetResponse {
  const labels = buildCategoryLabelMap([...categories]);
  const lines: CategoryAnalysis[] = categories
    .map((c) => ({
      ...NO_HISTORY,
      categoryId: c.id,
      categoryName: labels.get(c.id) ?? c.name,
      isIncome: isIncomeCategory(c),
      categoryType: c.categoryType,
    }))
    .sort((a, b) => compareCategoryPaths(a.categoryName, b.categoryName));

  const open = accounts
    .filter(isTransferLineAccount)
    .sort((a, b) => a.name.localeCompare(b.name));
  const asLine = (a: Account): TransferAnalysis => ({
    ...NO_HISTORY,
    accountId: a.id,
    accountName: a.name,
    accountType: a.accountType,
  });
  const transfers = open.map(asLine);
  // A transfer in counted as income is drawn from money held (a savings
  // reserve), so a card, loan or line of credit is offered only as a
  // destination, never as a source of income.
  const incomeTransfers = open
    .filter((a) => !LIABILITY_ACCOUNT_TYPES.has(a.accountType))
    .map(asLine);

  return {
    categories: lines,
    transfers,
    incomeTransfers,
    estimatedMonthlyIncome: 0,
    totalBudgeted: 0,
    totalTransfers: 0,
    projectedMonthlySavings: 0,
    analysisWindow: { startDate: today, endDate: today, months: 0 },
  };
}
