import type { BulkUpdateFilters } from '@/types/transaction';
import { budgetFloatParams, type BudgetFloatFilter } from '@/lib/budget-float-filter';
import { sankeyFlowFields, type SankeyFlowFilter } from '@/lib/sankey-flow-filter';

/**
 * The filters the register's own list request sends, less the date range
 * (the page's `calendarFilters` memo). `reportSide` is the report scope and
 * travels separately as `reportCategoryScope`.
 */
export type RegisterListFilters = Omit<
  BulkUpdateFilters,
  'floatBudgetId' | 'floatCategoryId' | 'flowNode' | 'flowAccountIds'
> & {
  reportSide?: 'income' | 'expense';
  /** Sent as the server's `floatBudgetId` and `floatCategoryId`. */
  budgetFloat?: BudgetFloatFilter;
  /** Sent as the server's `flowNode` and `flowAccountIds`. */
  sankeyFlow?: SankeyFlowFilter;
};

/**
 * The `filters` a select-all ("filter" mode) bulk update or delete sends.
 *
 * Derived from the register's own filters by spreading them, never by listing
 * fields one by one: the hand-listed version once dropped the status, entry
 * currency, attachment and KEY:VALUE tag filters, so a select-all changed or
 * deleted every row the remaining filters matched, including the rows the
 * register had hidden and the person never counted. A filter added to the
 * register now reaches the bulk request too (and a server that does not know
 * it refuses the request rather than ignoring it).
 *
 * The tag-key operator is sent only with a key: without one it filters
 * nothing, and the register's control always holds an operator. Undefined
 * values are dropped so the payload carries only what narrows.
 */
export function bulkSelectionFilters(
  registerFilters: RegisterListFilters,
  startDate: string,
  endDate: string,
): BulkUpdateFilters {
  const { reportSide, budgetFloat, sankeyFlow, tagKeyOp, ...rest } = registerFilters;
  const filters: BulkUpdateFilters = {
    ...rest,
    ...budgetFloatParams(budgetFloat),
    ...sankeyFlowFields(sankeyFlow),
    tagKeyOp: rest.tagKey ? tagKeyOp : undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
  };
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value !== undefined),
  ) as BulkUpdateFilters;
}
