import type { ExportTableQuery } from "./export-table-queries";

/**
 * The filters a person named. Kept beside `export-table-queries.ts` so that
 * file stays under the line ceiling.
 */
export const SAVED_FILTER_EXPORTS: readonly ExportTableQuery[] = [
  {
    key: "saved_filters",
    sql: "SELECT * FROM saved_filters WHERE user_id = $1",
  },
];
