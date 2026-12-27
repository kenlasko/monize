import type { ExportTableQuery } from "./export-table-queries";

/**
 * What a user keeps beside a security: its documents and its split history
 * (issue #3324). Listed after the securities every row references; kept beside
 * `export-table-queries.ts` so that file stays under the line ceiling.
 */
export const SECURITY_RECORD_EXPORTS: readonly ExportTableQuery[] = [
  {
    key: "security_documents",
    sql: "SELECT * FROM security_documents WHERE user_id = $1",
  },
  {
    key: "security_splits",
    sql: "SELECT * FROM security_splits WHERE user_id = $1",
  },
];
