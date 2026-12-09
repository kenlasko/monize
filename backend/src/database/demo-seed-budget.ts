import { EntityManager } from "typeorm";
import { demoBudget, type DemoBudgetLine } from "./demo-seed-data/budgets";

/** The ids the budget's lines point at, by the demo data's own names. */
export interface DemoBudgetIdMaps {
  accountMap: ReadonlyMap<string, string>;
  categoryMap: ReadonlyMap<string, string>;
}

/** A line's target id, or null when the seed did not write it. */
function lineTarget(
  line: DemoBudgetLine,
  maps: DemoBudgetIdMaps,
): { categoryId: string | null; transferAccountId: string | null } | null {
  if (line.isFloat) return { categoryId: null, transferAccountId: null };
  if (line.transferAccountKey) {
    const id = maps.accountMap.get(line.transferAccountKey);
    return id ? { categoryId: null, transferAccountId: id } : null;
  }
  const id = line.categoryPath ? maps.categoryMap.get(line.categoryPath) : null;
  return id ? { categoryId: id, transferAccountId: null } : null;
}

/**
 * Write the demo budget and its lines, starting on `periodStart`, in the
 * caller's transaction. A line whose category or account the seed did not
 * write is left out. Returns the budget's id; its periods are opened and
 * closed by the budget period service, which freezes the actuals.
 */
export async function insertDemoBudget(
  manager: EntityManager,
  userId: string,
  periodStart: string,
  maps: DemoBudgetIdMaps,
): Promise<{ budgetId: string; lines: number }> {
  const b = demoBudget;
  const [budget] = await manager.query(
    `INSERT INTO budgets (
       user_id, name, description, budget_type, period_start,
       base_income, strategy, is_active, currency_code
     ) VALUES ($1, $2, $3, 'MONTHLY', $4, $5, $6, true, 'CAD')
     RETURNING id`,
    [userId, b.name, b.description, periodStart, b.baseIncome, b.strategy],
  );
  let lines = 0;
  for (const [sortOrder, line] of b.lines.entries()) {
    const target = lineTarget(line, maps);
    if (!target) continue;
    await manager.query(
      // income-flag-ok: budget_categories.is_income, the line's direction
      `INSERT INTO budget_categories (budget_id, category_id, transfer_account_id, is_transfer, is_float, category_group, amount, is_income,
         rollover_type, rollover_cap, flex_group, include_subcategories, notes, sort_order
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        budget.id,
        target.categoryId,
        target.transferAccountId,
        target.transferAccountId !== null,
        !!line.isFloat,
        line.categoryGroup ?? null,
        line.amount,
        !!line.isIncome,
        line.rolloverType ?? "NONE",
        line.rolloverCap ?? null,
        line.flexGroup ?? null,
        !!line.includeSubcategories,
        line.notes ?? null,
        sortOrder,
      ],
    );
    lines++;
  }
  return { budgetId: budget.id, lines };
}
