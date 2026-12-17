import { EntityManager } from "typeorm";
import { ActionHistory } from "./entities/action-history.entity";

export const BUDGET_BUCKET_COLUMNS = new Set([
  "id",
  "budget_id",
  "name",
  "target_type",
  "target_value",
  "carry_over",
  "carry_cap",
  "sort_order",
  "created_at",
  "updated_at",
]);
export const BUDGET_LINE_COLUMNS = new Set([
  "id",
  "budget_id",
  "category_id",
  "transfer_account_id",
  "is_transfer",
  "category_group",
  "amount",
  // income-flag-ok: the budget line's own direction column, not a category type
  "is_income",
  "rollover_type",
  "rollover_cap",
  "flex_group",
  "alert_warn_percent",
  "alert_critical_percent",
  "notes",
  "sort_order",
  "created_at",
  "updated_at",
  "bucket_id",
  "include_subcategories",
  "is_float",
]);

/** A line's month amounts (docs/specs/budget-monthly-plan.md). */
export const BUDGET_LINE_MONTH_COLUMNS = new Set([
  "id",
  "budget_category_id",
  "month",
  "amount",
  "created_at",
  "updated_at",
]);

const COLUMNS: Record<string, Set<string>> = {
  budget_buckets: BUDGET_BUCKET_COLUMNS,
  budget_categories: BUDGET_LINE_COLUMNS,
  budget_category_months: BUDGET_LINE_MONTH_COLUMNS,
};
const toSnake = (str: string): string =>
  str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/**
 * The snapshot of a deleted budget holds its buckets and lines, each line
 * with its month amounts (the periods cascaded away and are not recorded).
 * Buckets go first: a line points at one; a line's month amounts follow it.
 * A category or account deleted since is cleared on the line, as the
 * foreign key's SET NULL would have done had the budget stayed. The
 * referents are locked (FOR KEY SHARE) before the decision, so one deleted
 * between the read and the insert cannot fail the insert (CONC-011).
 */
export async function restoreBudgetChildren(
  manager: EntityManager,
  action: ActionHistory,
  insert: (table: string, row: Record<string, any>) => Promise<void>,
): Promise<void> {
  const snapshot = action.beforeData as Record<string, any>;
  const buckets: Record<string, any>[] = snapshot?.buckets ?? [];
  const lines: Record<string, any>[] = snapshot?.categories ?? [];
  const alive = async (table: string, ids: string[]): Promise<Set<string>> =>
    new Set(
      ids.length === 0
        ? []
        : (
            await manager.query(
              `SELECT id FROM ${table} WHERE user_id = $1 AND id = ANY($2) FOR KEY SHARE`,
              [action.userId, ids],
            )
          ).map((r: { id: string }) => r.id),
    );
  const pick = (row: Record<string, any>, table: string) =>
    Object.fromEntries(
      Object.entries(row).filter(([k]) => COLUMNS[table].has(toSnake(k))),
    );
  for (const bucket of buckets) {
    await insert("budget_buckets", {
      ...pick(bucket, "budget_buckets"),
      budgetId: action.entityId,
    });
  }
  const categories = await alive(
    "categories",
    lines.map((l) => l.categoryId).filter(Boolean),
  );
  const accounts = await alive(
    "accounts",
    lines.map((l) => l.transferAccountId).filter(Boolean),
  );
  // A snapshot from before `uq_budget_categories_budget_category` can hold
  // two lines for one category; the oldest is restored, as the migration and
  // a backup restore keep it (#2710 M-10).
  const repeated = repeatedCategoryLines(lines);
  for (const line of lines) {
    if (repeated.has(line.id)) continue;
    await insert("budget_categories", {
      ...pick(line, "budget_categories"),
      budgetId: action.entityId,
      categoryId: categories.has(line.categoryId) ? line.categoryId : null,
      transferAccountId: accounts.has(line.transferAccountId)
        ? line.transferAccountId
        : null,
    });
    const months: Record<string, any>[] = line.monthAmounts ?? [];
    for (const month of months) {
      await insert("budget_category_months", {
        ...pick(month, "budget_category_months"),
        budgetCategoryId: line.id,
      });
    }
  }
}

/**
 * The ids of a snapshot's lines that repeat a category another line of it
 * already has: every line of a category but the oldest (`createdAt`, then
 * `id`; a line with no `createdAt` last).
 */
export function repeatedCategoryLines(
  lines: readonly Record<string, any>[],
): Set<string> {
  const byCategory = new Map<string, Record<string, any>[]>();
  for (const line of lines) {
    if (!line.categoryId) continue;
    byCategory.set(line.categoryId, [
      ...(byCategory.get(line.categoryId) ?? []),
      line,
    ]);
  }
  const time = (line: Record<string, any>) =>
    line.createdAt == null ? Infinity : new Date(line.createdAt).getTime();
  const repeated = new Set<string>();
  for (const group of byCategory.values()) {
    const ordered = [...group].sort(
      (a, b) => time(a) - time(b) || String(a.id).localeCompare(String(b.id)),
    );
    for (const line of ordered.slice(1)) repeated.add(line.id);
  }
  return repeated;
}
