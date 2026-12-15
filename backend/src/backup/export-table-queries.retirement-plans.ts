import type { ExportTableQuery } from "./export-table-queries";

/**
 * The retirement plan tables (docs/specs/retirement-accounts.md section 6),
 * parents before children: the plan, then what hangs from it (its accounts,
 * limits and years), then the kinds and limit years that reference those.
 * Listed after the tax form lines, the payees, the categories and the accounts
 * the rows reference; kept beside `export-table-queries.ts` so that file stays
 * under the line ceiling.
 */
export const RETIREMENT_PLAN_EXPORTS: readonly ExportTableQuery[] = [
  {
    key: "retirement_plans",
    sql: "SELECT * FROM retirement_plans WHERE user_id = $1 ORDER BY name, id",
  },
  {
    key: "retirement_plan_accounts",
    sql: "SELECT * FROM retirement_plan_accounts WHERE user_id = $1 ORDER BY plan_id, account_id, valid_from NULLS FIRST, id",
  },
  {
    key: "retirement_plan_limits",
    sql: "SELECT * FROM retirement_plan_limits WHERE user_id = $1 ORDER BY plan_id, position, id",
  },
  {
    key: "retirement_plan_kinds",
    sql: "SELECT * FROM retirement_plan_kinds WHERE user_id = $1 ORDER BY plan_id, position, id",
  },
  {
    key: "retirement_plan_years",
    sql: "SELECT * FROM retirement_plan_years WHERE user_id = $1 ORDER BY plan_id, tax_year",
  },
  {
    key: "retirement_plan_limit_years",
    sql: "SELECT * FROM retirement_plan_limit_years WHERE user_id = $1 ORDER BY limit_id, tax_year",
  },
];
