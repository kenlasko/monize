/**
 * The JSONB columns an undo re-inserts, by table: checked against
 * `database/schema.sql` in both directions by `undo-jsonb-columns.spec.ts`.
 */
export const UNDO_JSONB_COLUMNS: Readonly<Record<string, ReadonlySet<string>>> =
  {
    scheduled_transactions: new Set(["custom_recurrence", "tag_ids"]),
    securities: new Set([
      "sector_weightings",
      "country_weightings",
      "asset_weightings",
    ]),
    budgets: new Set(["config"]),
    custom_reports: new Set(["filters", "config"]),
    investment_reports: new Set(["config"]),
  };

/**
 * A snapshot value as a raw INSERT binds it. The driver sends a JavaScript
 * array as a PostgreSQL array literal: right for a `TEXT[]` column
 * (`payees.abbreviations`), refused by a JSONB one (issue #3436).
 */
export function undoInsertValue(
  tableName: string,
  column: string,
  value: unknown,
): unknown {
  return Array.isArray(value) && UNDO_JSONB_COLUMNS[tableName]?.has(column)
    ? JSON.stringify(value)
    : value;
}
