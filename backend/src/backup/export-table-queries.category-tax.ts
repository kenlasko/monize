import type { ExportTableQuery } from "./export-table-queries";

/**
 * The rows that narrow what a category's tax form line counts: the tags it
 * requires (issue #3021) and the payees it counts or leaves out (issue
 * #3044). Listed after the category tax lines, the tags and the payees every
 * row references; kept beside `export-table-queries.ts` so that file stays
 * under the line ceiling.
 */
export const CATEGORY_TAX_LINE_FILTER_EXPORTS: readonly ExportTableQuery[] = [
  {
    key: "category_tax_line_tags",
    sql: "SELECT * FROM category_tax_line_tags WHERE user_id = $1 ORDER BY category_tax_line_id, tag_id",
  },
  {
    key: "category_tax_line_payees",
    sql: "SELECT * FROM category_tax_line_payees WHERE user_id = $1 ORDER BY category_tax_line_id, payee_id",
  },
];
