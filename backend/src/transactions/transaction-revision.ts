import type { EntityManager } from "typeorm";

/**
 * A transaction's revision: its `updated_at` as exact text. A BEFORE UPDATE
 * trigger bumps `updated_at` on every write, and text keeps the microseconds
 * that a JS Date would drop. One expression for the preview that signs it and
 * the update that checks it (CONC-001), so the two cannot format differently.
 */
export const TRANSACTION_REVISION_SQL = `to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

/** The row's current revision; null when `updated_at` is NULL or the row is not found. */
export async function readTransactionRevision(
  m: EntityManager,
  id: string,
): Promise<string | null> {
  const rows: Array<{ revision: string | null }> = await m.query(
    `SELECT ${TRANSACTION_REVISION_SQL} AS revision FROM transactions WHERE id = $1`,
    [id],
  );
  return rows[0]?.revision ?? null;
}
