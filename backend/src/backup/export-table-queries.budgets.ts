import type { ExportTableQuery } from "./export-table-queries";

/**
 * The budget tables, parents before children: the budget, its buckets (a
 * line's bucket_id references one), its lines, each line's month amounts
 * (INV-BUDGET-007), then its periods and what hangs from them. Listed after
 * the accounts and categories the lines reference; kept beside
 * `export-table-queries.ts` so that file stays under the line ceiling.
 */
export const BUDGET_EXPORTS: readonly ExportTableQuery[] = [
  { key: "budgets", sql: "SELECT * FROM budgets WHERE user_id = $1" },
  {
    // Before budget_categories, whose bucket_id references it.
    key: "budget_buckets",
    sql: `SELECT bb.* FROM budget_buckets bb
          JOIN budgets b ON bb.budget_id = b.id
          WHERE b.user_id = $1`,
  },
  {
    key: "budget_categories",
    sql: `SELECT bc.* FROM budget_categories bc
          JOIN budgets b ON bc.budget_id = b.id
          WHERE b.user_id = $1`,
  },
  {
    // After budget_categories, whose id it references.
    key: "budget_category_months",
    sql: `SELECT bcm.* FROM budget_category_months bcm
          JOIN budget_categories bc ON bcm.budget_category_id = bc.id
          JOIN budgets b ON bc.budget_id = b.id
          WHERE b.user_id = $1`,
  },
  {
    key: "budget_periods",
    sql: `SELECT bp.* FROM budget_periods bp
          JOIN budgets b ON bp.budget_id = b.id
          WHERE b.user_id = $1`,
  },
  {
    key: "budget_period_categories",
    sql: `SELECT bpc.* FROM budget_period_categories bpc
          JOIN budget_periods bp ON bpc.budget_period_id = bp.id
          JOIN budgets b ON bp.budget_id = b.id
          WHERE b.user_id = $1`,
  },
  {
    key: "budget_period_buckets",
    sql: `SELECT bpb.* FROM budget_period_buckets bpb
          JOIN budget_periods bp ON bpb.budget_period_id = bp.id
          JOIN budgets b ON bp.budget_id = b.id
          WHERE b.user_id = $1`,
  },
];
