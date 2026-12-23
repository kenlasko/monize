import type { SpecialCategoryFilterId } from '@/lib/categoryUtils';
import type { BudgetFloatFilter } from '@/lib/budget-float-filter';
import { sankeyFlowParams, type SankeyFlowFilter } from '@/lib/sankey-flow-filter';
import type { IncomeExpenseSide } from '@/lib/transactions';

/**
 * What a drill-down from a report into Transactions filters by. `categoryId`
 * is a category's id or one of the `SPECIAL_CATEGORY_FILTER_IDS` pseudo-ids
 * (`uncategorized`, `transfer`, ...); `categoryType` asks for every category of
 * one type, which `useTransactionFilters` reads ahead of `categoryId`.
 * `targetTransactionId` lands on the page holding that row and flashes it.
 */
export interface TransactionsHrefOptions {
  categoryId?: string | SpecialCategoryFilterId | null;
  categoryIds?: readonly string[];
  accountIds?: readonly string[];
  payeeIds?: readonly string[];
  /** The payees hidden ("every payee but these"); `payeeIds` wins when both are given. */
  excludePayeeIds?: readonly string[];
  tagIds?: readonly string[];
  search?: string;
  startDate?: string;
  endDate?: string;
  /** The register's minimum amount, signed: a positive one leaves money going out off the list. */
  amountFrom?: string;
  categoryType?: 'income' | 'expense';
  reportSide?: IncomeExpenseSide;
  /** Only what one budget's float counts (Where the Float Went). */
  budgetFloat?: BudgetFloatFilter;
  /** Only the transfers one Cash Flow Sankey node counts. */
  sankeyFlow?: SankeyFlowFilter;
  targetTransactionId?: string;
  /** Overrides the stored Show Accounts toggle so a named closed account is not pruned. */
  accountStatus?: 'all';
}

/**
 * The Transactions URL a report links to, in the parameters
 * `useTransactionFilters` reads: `categoryId`, `categoryType`, `categoryIds`,
 * `accountIds`, `payeeIds`, `excludePayeeIds`, `tagIds` (lists comma-separated), `search`,
 * `startDate`, `endDate`, `amountFrom`, `reportSide`, `floatBudgetId`, `floatCategoryId`,
 * `flowNode`, `flowAccountIds`, `targetTransactionId`, `accountStatus`. An absent or
 * empty value is left out, since any parameter at all replaces the reader's
 * stored filters.
 */
export function buildTransactionsHref(options: TransactionsHrefOptions): string {
  const params = new URLSearchParams();
  const setList = (key: string, values: readonly string[] | undefined) => {
    if (values && values.length > 0) params.set(key, values.join(','));
  };
  if (options.categoryType) params.set('categoryType', options.categoryType);
  if (options.categoryId) params.set('categoryId', options.categoryId);
  setList('categoryIds', options.categoryIds);
  setList('accountIds', options.accountIds);
  if (options.accountStatus) params.set('accountStatus', options.accountStatus);
  setList('payeeIds', options.payeeIds);
  if (!options.payeeIds?.length) setList('excludePayeeIds', options.excludePayeeIds);
  setList('tagIds', options.tagIds);
  if (options.search) params.set('search', options.search);
  if (options.startDate) params.set('startDate', options.startDate);
  if (options.endDate) params.set('endDate', options.endDate);
  if (options.amountFrom) params.set('amountFrom', options.amountFrom);
  if (options.reportSide) params.set('reportSide', options.reportSide);
  if (options.budgetFloat) {
    params.set('floatBudgetId', options.budgetFloat.budgetId);
    if (options.budgetFloat.categoryId) {
      params.set('floatCategoryId', options.budgetFloat.categoryId);
    }
  }
  for (const [key, value] of Object.entries(sankeyFlowParams(options.sankeyFlow, options.accountIds))) {
    params.set(key, value);
  }
  if (options.targetTransactionId) params.set('targetTransactionId', options.targetTransactionId);
  const query = params.toString();
  return query ? `/transactions?${query}` : '/transactions';
}

/** The report owns the account selection for this visit, including All Accounts.
 * A saved Active/Closed register preference could otherwise prune its accounts. */
export function buildReportRegisterHref(
  accountIds: readonly string[],
  filters: Omit<TransactionsHrefOptions, 'accountIds' | 'accountStatus'>,
): string {
  return buildTransactionsHref({ ...filters, accountIds, accountStatus: 'all' });
}
