import type { RefRule } from "./support-backup-integrity";

/**
 * The scrub rules of the budget tables, kept apart from
 * `support-backup-integrity.ts`, which is at the repository's 800-line
 * ceiling, and spread into its `REFS` where the budget block stood.
 *
 * What cannot outlive its parent (NOT NULL, CASCADE) drops the row: a
 * budget's buckets, lines and periods, a period's line and bucket snapshots,
 * and a line's month amounts (INV-BUDGET-007). An optional link (a line's
 * category, account or bucket) is cleared instead.
 */
export const BUDGET_REFS: Record<string, RefRule[]> = {
  budget_buckets: [
    { column: "budget_id", refTable: "budgets", onMissing: "dropRow" },
  ],
  budget_categories: [
    { column: "budget_id", refTable: "budgets", onMissing: "dropRow" },
    { column: "category_id", refTable: "categories", onMissing: "null" },
    { column: "transfer_account_id", refTable: "accounts", onMissing: "null" },
    // Nullable, ON DELETE SET NULL: a line without its bucket is unassigned.
    { column: "bucket_id", refTable: "budget_buckets", onMissing: "null" },
  ],
  budget_periods: [
    { column: "budget_id", refTable: "budgets", onMissing: "dropRow" },
  ],
  budget_period_categories: [
    {
      column: "budget_period_id",
      refTable: "budget_periods",
      onMissing: "dropRow",
    },
    {
      column: "budget_category_id",
      refTable: "budget_categories",
      onMissing: "dropRow",
    },
    { column: "category_id", refTable: "categories", onMissing: "null" },
  ],
  budget_category_months: [
    {
      column: "budget_category_id",
      refTable: "budget_categories",
      onMissing: "dropRow",
    },
  ],
  budget_period_buckets: [
    {
      column: "budget_period_id",
      refTable: "budget_periods",
      onMissing: "dropRow",
    },
    // Nullable, ON DELETE SET NULL: the row keeps bucket_name without it.
    { column: "bucket_id", refTable: "budget_buckets", onMissing: "null" },
  ],
};
