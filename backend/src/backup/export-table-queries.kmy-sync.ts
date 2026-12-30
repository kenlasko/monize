import type { ExportTableQuery } from "./export-table-queries";

/**
 * KMyMoney sync keys (docs/specs/kmymoney-sync.md section 9): a restored
 * profile keeps them, so its next upload syncs instead of doubling. Listed
 * after every row they reference; the keyless marker travels like any row.
 * Kept beside `export-table-queries.ts` so that file stays under the line
 * ceiling.
 */
export const KMY_SYNC_EXPORTS: readonly ExportTableQuery[] = [
  {
    key: "kmy_sync_files",
    sql: "SELECT * FROM kmy_sync_files WHERE user_id = $1 ORDER BY created_at, id",
  },
  {
    key: "kmy_sync_entities",
    sql: "SELECT * FROM kmy_sync_entities WHERE user_id = $1",
  },
  {
    key: "kmy_sync_transactions",
    sql: "SELECT * FROM kmy_sync_transactions WHERE user_id = $1",
  },
  {
    key: "kmy_sync_transaction_rows",
    sql: "SELECT * FROM kmy_sync_transaction_rows WHERE user_id = $1",
  },
];
