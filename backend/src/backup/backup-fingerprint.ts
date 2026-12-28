import { createHash } from "crypto";
import { EntityManager } from "typeorm";

import {
  buildExportTableQueries,
  ExportTableQuery,
} from "./export-table-queries";

/**
 * A digest of what a backup of one account would hold, so a backup that would
 * repeat the last one can be skipped (the desktop shell's backup on exit).
 *
 * It is worked out by the database, from the export's own queries, so a table
 * added to the backup is covered without a second list. Equal digests mean
 * "nothing worth another backup", not "byte for byte the same file": rows and
 * columns Monize rewrites by itself are left out, or an unattended price
 * refresh would count as the person's change. What is left out is still in
 * every backup; the schedule picks it up.
 */

/** Tables that never decide whether another backup is worth making. */
export const FINGERPRINT_SKIPPED_TABLES: ReadonlySet<string> = new Set([
  "attachment_blobs", // the bytes; `transaction_attachments` carries their checksum
  "auto_backup_settings", // written by the backup itself
  "monthly_account_balances", // derived from the ledger
  "notifications", // written by background checks
  "notification_portfolio_state", // bookkeeping of those checks
  "gem_strategy_signals", // computed from downloaded prices
  "payee_lookup_usage", // a usage counter
]);

/** Which rows of a table count, where not all of them do. */
const COUNTED_ROWS: Readonly<Record<string, string>> = {
  // Every other price is downloaded again or derived from a transaction.
  security_prices: "t.source = 'manual'",
};

/** Columns Monize writes by itself, whatever table they are in. */
const VOLATILE_COLUMNS = [
  "updated_at",
  "last_client_timezone",
  "last_seen_version",
  "sector_data_updated_at",
  "historical_backfill_attempted_at",
] as const;

/**
 * The password's part of a backup file. A new password, or the first one, is
 * a change: the last file opens with the old one, or with none.
 */
const BACKUP_KEY_SQL =
  "SELECT backup_encryption_enabled, backup_key_wrap FROM users WHERE id = $1";

function countedQueries(): ExportTableQuery[] {
  return buildExportTableQueries(
    async function* () {},
    (row) => row,
  ).filter(({ key }) => !FINGERPRINT_SKIPPED_TABLES.has(key));
}

/** One row per table: how many rows, and an order-independent sum of their hashes. */
function digestSql(sql: string, where = "true"): string {
  return `SELECT count(*)::text AS n,
                 COALESCE(sum(hashtextextended(
                   (to_jsonb(t) - $2::text[])::text, 0)::numeric), 0)::text AS h
            FROM (${sql}) t
           WHERE ${where}`;
}

/** Runs under the caller's identity and transaction. */
export async function computeBackupFingerprint(
  manager: EntityManager,
  userId: string,
): Promise<string> {
  const digest = createHash("sha256");
  const parts = [
    ...countedQueries(),
    { key: "backup_key", sql: BACKUP_KEY_SQL },
  ];
  for (const { key, sql } of parts) {
    const rows: { n: string; h: string }[] = await manager.query(
      digestSql(sql, COUNTED_ROWS[key]),
      [userId, [...VOLATILE_COLUMNS]],
    );
    digest.update(`${key}:${rows[0]?.n}:${rows[0]?.h}\n`);
  }
  return digest.digest("hex");
}
