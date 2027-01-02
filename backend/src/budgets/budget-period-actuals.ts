import type { EntityManager } from "typeorm";
import { FxAggregate } from "../common/fx-aggregate";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import type { BudgetActualsBasis } from "./budget-actuals-basis";
import { lineSpendingKey } from "./budget-float-spending.util";
import {
  queryCategorySpending,
  resolveBudgetIncome,
  resolveCategorySpent,
  resolveCategorySpentAggregate,
  resolveOutsideTransferIncome,
  resolveOutsideTransferIncomeAggregate,
} from "./budget-spending.util";
import type { BudgetCategory } from "./entities/budget-category.entity";

/** A period's actuals: per line, and the income an income-linked line reads. */
export interface PeriodActuals {
  /** Signed net per budget line id, as `resolveCategorySpent` returns it. */
  lines: Map<string, number>;
  /**
   * The same per line as an aggregate, which the period's totals fold and read
   * once rather than adding the lines' four-place readings (INV-REPORT-005).
   */
  lineAggregates: Map<string, FxAggregate>;
  /** The income `config.transfersInAsIncome` adds (issue #2141); 0 when off. */
  outsideTransferIncome: number;
  /** The same as an aggregate, for the period's income totals. */
  outsideTransferIncomeAggregate: FxAggregate;
  /** `resolveBudgetIncome` over the same read (the summary's linked income). */
  linkedIncome: number;
  /** Whether a row was left out because no exchange rate is stored for it. */
  rateMissing: boolean;
}

/**
 * The period's actuals per budget line, through the same query as the live
 * budget page (`queryCategorySpending`): converted into the budget's
 * currency, without the accounts the budget excludes, and read on the
 * caller's own transaction. The close and a later recalculation both read them
 * here, the second with the `basis` the period was closed with.
 *
 * A line with a row that had no rate records its converted part; the
 * `actual_amount` column has no "unknown" (residual of A26-H12).
 */
export async function readPeriodActuals(
  manager: EntityManager,
  source: {
    userId: string;
    budgetId: string;
    lines: BudgetCategory[];
    periodStart: string;
    periodEnd: string;
    basis?: BudgetActualsBasis;
  },
): Promise<PeriodActuals> {
  const { lines: budgetCategories } = source;
  const spending = await queryCategorySpending(
    manager.getRepository(Transaction),
    manager.getRepository(TransactionSplit),
    source.userId,
    budgetCategories,
    source.periodStart,
    source.periodEnd,
    source.budgetId,
    undefined,
    source.basis,
  );

  const lines = new Map<string, number>();
  const lineAggregates = new Map<string, FxAggregate>();
  for (const bc of budgetCategories) {
    if ((bc.isTransfer && bc.transferAccountId) || lineSpendingKey(bc)) {
      lines.set(
        bc.id,
        resolveCategorySpent(
          bc,
          spending.spendingMap,
          spending.transferSpendingMap,
          spending.transferIncomeMap,
        ),
      );
      lineAggregates.set(bc.id, resolveCategorySpentAggregate(bc, spending));
    }
  }
  const outsideTransferIncomeAggregate =
    resolveOutsideTransferIncomeAggregate(spending);
  return {
    lines,
    lineAggregates,
    outsideTransferIncome: resolveOutsideTransferIncome(spending),
    outsideTransferIncomeAggregate,
    linkedIncome: resolveBudgetIncome(budgetCategories, spending),
    rateMissing: [
      ...lineAggregates.values(),
      outsideTransferIncomeAggregate,
    ].some((aggregate) => aggregate.missingPairs.length > 0),
  };
}
