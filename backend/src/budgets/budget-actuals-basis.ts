import type { EntityManager } from "typeorm";
import { categoryTypeIs } from "../categories/category-type.util";
import type { BudgetCategory } from "./entities/budget-category.entity";

/**
 * What decides which rows a budget's actuals count, for a period read with
 * settings other than the budget's of today: a closed period recalculated with
 * the ones it was closed with (docs/specs/budget-closed-period-recalculation.md
 * section 4). Without one, the budget row and its lines are read from the
 * database.
 */
export interface BudgetActualsBasis {
  /** As `budgets.config`: the excluded accounts and the transfers-in switch. */
  config: unknown;
  /** The budget's whole set of lines at that time. */
  lines: readonly Pick<
    BudgetCategory,
    "categoryId" | "transferAccountId" | "isTransfer" | "includeSubcategories"
  >[];
}

/** The budget-wide facts `queryCategorySpendingBuckets` decides its read by. */
export interface BudgetActualsRow {
  currency_code: string;
  config: unknown;
  transfer_account_ids?: string[] | null;
  transfer_category_ids?: string[] | null;
  lined_category_ids?: string[] | null;
  rollup_category_ids?: string[] | null;
}

/** The budget's row, or its `basis` where the caller gives one. */
export async function readBudgetActualsRow(
  manager: Pick<EntityManager, "query">,
  budgetId: string,
  basis?: BudgetActualsBasis,
): Promise<BudgetActualsRow[]> {
  if (!basis) {
    return manager.query(
      `SELECT b.currency_code, b.config,
            ARRAY(
              SELECT bc.transfer_account_id::text FROM budget_categories bc
              WHERE bc.budget_id = b.id AND bc.is_transfer = true
                AND bc.transfer_account_id IS NOT NULL
            ) AS transfer_account_ids,
            ARRAY(
              SELECT DISTINCT bc.category_id::text FROM budget_categories bc
                JOIN categories c ON c.id = bc.category_id
              WHERE bc.budget_id = b.id AND ${categoryTypeIs("c", "transfer")}
            ) AS transfer_category_ids,
            ARRAY(
              SELECT DISTINCT bc.category_id::text FROM budget_categories bc
              WHERE bc.budget_id = b.id AND bc.category_id IS NOT NULL
            ) AS lined_category_ids,
            ARRAY(
              SELECT DISTINCT bc.category_id::text FROM budget_categories bc
              WHERE bc.budget_id = b.id AND bc.category_id IS NOT NULL
                AND bc.include_subcategories = true
            ) AS rollup_category_ids
       FROM budgets b WHERE b.id = $1`,
      [budgetId],
    );
  }

  const lined = distinct(basis.lines.map((line) => line.categoryId));
  const rows: Pick<
    BudgetActualsRow,
    "currency_code" | "transfer_category_ids"
  >[] = await manager.query(
    `SELECT b.currency_code,
            ARRAY(
              SELECT c.id::text FROM categories c
              WHERE c.id = ANY($2::uuid[]) AND ${categoryTypeIs("c", "transfer")}
            ) AS transfer_category_ids
       FROM budgets b WHERE b.id = $1`,
    [budgetId, lined],
  );
  return rows.map((row) => ({
    ...row,
    config: basis.config,
    transfer_account_ids: distinct(
      basis.lines
        .filter((line) => line.isTransfer)
        .map((line) => line.transferAccountId),
    ),
    lined_category_ids: lined,
    rollup_category_ids: distinct(
      basis.lines
        .filter((line) => line.includeSubcategories)
        .map((line) => line.categoryId),
    ),
  }));
}

function distinct(ids: readonly (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== null))];
}
