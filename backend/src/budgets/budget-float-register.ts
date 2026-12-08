import { NotFoundException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { categoryTypeIs } from "../categories/category-type.util";
import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";
import {
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
} from "../common/investment-filter.util";
import { tr } from "../i18n/translate";
import { readCategoryOwners } from "./budget-category-rollup.util";
import {
  floatClaimedCategoryIds,
  floatSplitUncategorizedSql,
  floatWholeUncategorizedSql,
} from "./budget-float-spending.util";
import { budgetExcludedAccountIds } from "./budget-spending.util";

/**
 * The transactions register limited to what a budget's float counts
 * (docs/specs/budget-float-line.md section 12, issue #2922): the Where the
 * Float Went card opens the register on one of its rows, and the register
 * lists exactly the postings that row's figure is made of.
 *
 * The rule is the float's own (`readFloatRows`): the same fragments decide
 * "uncategorized" and "unclaimed", and the claimed set comes from the same
 * roll-up resolver. Investment charge postings count on the float but are not
 * register rows, so a register filtered this way never lists them.
 */

/** The `floatCategoryId` value that asks for the float's uncategorized row. */
export const FLOAT_FILTER_UNCATEGORIZED = "uncategorized";

/** The float filter as a request names it. */
export interface FloatRegisterFilter {
  budgetId: string;
  /**
   * One row of the float's breakdown: a category id, or
   * `FLOAT_FILTER_UNCATEGORIZED`; absent for every posting the float counts.
   */
  categoryId?: string;
}

/** The float filter resolved against the budget, once per request. */
export interface FloatRegisterScope {
  /** The budget's owner: the float counts only the owner's own rows. */
  ownerId: string;
  excludedAccountIds: string[];
  /** Every category a line of the budget counts (INV-BUDGET-005). */
  claimedCategoryIds: string[];
  /** A category id, `null` for no category, `undefined` for every row. */
  categoryId?: string | null;
}

/**
 * Reads the budget a float filter names, refusing one that is not the
 * caller's or has no float line: a register filtered by a float that does not
 * exist would list nothing and look like an empty period.
 */
export async function resolveFloatRegisterScope(
  manager: Pick<EntityManager, "query">,
  userId: string,
  filter: FloatRegisterFilter,
): Promise<FloatRegisterScope> {
  const rows = (await manager.query(
    `SELECT b.config,
            EXISTS (
              SELECT 1 FROM budget_categories bc
               WHERE bc.budget_id = b.id AND bc.is_float = true
            ) AS has_float,
            ARRAY(
              SELECT DISTINCT bc.category_id::text FROM budget_categories bc
               WHERE bc.budget_id = b.id AND bc.category_id IS NOT NULL
            ) AS lined,
            ARRAY(
              SELECT DISTINCT bc.category_id::text FROM budget_categories bc
               WHERE bc.budget_id = b.id AND bc.category_id IS NOT NULL
                 AND bc.include_subcategories = true
            ) AS rollup
       FROM budgets b
      WHERE b.id = $1 AND b.user_id = $2`,
    [filter.budgetId, userId],
  )) as Array<{
    config: unknown;
    has_float: boolean;
    lined: string[] | null;
    rollup: string[] | null;
  }>;
  const budget = rows[0];
  if (!budget) {
    throw new NotFoundException(
      tr(
        "errors.budgets.notFound",
        `Budget with ID ${filter.budgetId} not found`,
        {
          id: filter.budgetId,
        },
      ),
    );
  }
  if (!budget.has_float) {
    throw new NotFoundException(
      tr(
        "errors.budgets.floatNotFound",
        `Budget with ID ${filter.budgetId} has no float`,
        { id: filter.budgetId },
      ),
    );
  }
  const lined = budget.lined ?? [];
  const owners = await readCategoryOwners(
    manager,
    userId,
    lined,
    budget.rollup ?? [],
  );
  return {
    ownerId: userId,
    excludedAccountIds: budgetExcludedAccountIds(budget.config),
    claimedCategoryIds: floatClaimedCategoryIds(lined, owners),
    ...(filter.categoryId === undefined
      ? {}
      : {
          categoryId:
            filter.categoryId === FLOAT_FILTER_UNCATEGORIZED
              ? null
              : filter.categoryId,
        }),
  };
}

/**
 * The float's postings as a register predicate over a transaction alias and
 * its LEFT JOINed split alias, one register row per posting: a plain row has
 * no split (`s.id IS NULL`), a split parent is matched through the split
 * lines the float counts, so only those lines are hydrated and summed, as the
 * category filter does. `prefix` names the bound parameters, so the listing
 * and the subqueries embedded in it never bind one name twice.
 */
export function floatRegisterPostingSql(
  transactionAlias: string,
  splitAlias: string,
  scope: FloatRegisterScope,
  prefix: string,
): { sql: string; params: Record<string, unknown> } {
  const t = `"${transactionAlias}"`;
  const s = `"${splitAlias}"`;
  const claimed = `${prefix}FloatClaimed`;
  const params: Record<string, unknown> = {
    [`${prefix}FloatOwner`]: scope.ownerId,
    [claimed]: scope.claimedCategoryIds,
  };
  const unclaimedExpense = (column: string) =>
    `EXISTS (SELECT 1 FROM categories float_category
              WHERE float_category.id = ${column}
                AND ${categoryTypeIs("float_category", "expense")})
       AND NOT (${column} = ANY(CAST(:${claimed} AS uuid[])))`;
  // One row of the breakdown: the posting's own category, or none.
  const rowOf = (column: string): string => {
    if (scope.categoryId === undefined) return "true";
    if (scope.categoryId === null) return `${column} IS NULL`;
    params[`${prefix}FloatCategory`] = scope.categoryId;
    return `${column} = :${prefix}FloatCategory`;
  };
  const whole = `(${s}.id IS NULL AND ${t}.is_split = false
      AND ${investmentLinkedTransactionExclusion(t)}
      AND ${rowOf(`${t}.category_id`)}
      AND ((${floatWholeUncategorizedSql(t)} AND ${t}.amount < 0)
        OR (${unclaimedExpense(`${t}.category_id`)})))`;
  const split = `(${s}.id IS NOT NULL
      AND ${investmentLinkedSplitExclusion(s)}
      AND ${rowOf(`${s}.category_id`)}
      AND ((${floatSplitUncategorizedSql(t, s)} AND ${s}.amount < 0)
        OR (${unclaimedExpense(`${s}.category_id`)})))`;
  const clauses = [
    `${t}.user_id = :${prefix}FloatOwner`,
    `${t}.status != 'VOID'`,
    assetValueChangeExclusionSql(t, s),
  ];
  if (scope.excludedAccountIds.length > 0) {
    params[`${prefix}FloatExcluded`] = scope.excludedAccountIds;
    clauses.push(
      `NOT (${t}.account_id = ANY(CAST(:${prefix}FloatExcluded AS uuid[])))`,
    );
  }
  clauses.push(`(${whole} OR ${split})`);
  return { sql: `(${clauses.join("\n    AND ")})`, params };
}
