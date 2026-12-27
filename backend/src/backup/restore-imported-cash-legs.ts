import { EntityManager } from "typeorm";

/** Why the repair left an entry as the file stores it. */
export type UnrepairedCashEntryReason =
  /** Something is attached to the row the repair would delete. */
  | "attached"
  /** The entry and its cash row disagree about VOID. */
  | "void"
  /** The repair would void or delete a reconciled cash row. */
  | "reconciled"
  /** An edit wrote the cash at a rate of 1; the original has the real one. */
  | "rate";

/** One restored entry the repair left alone, as the restore result names it. */
export interface UnrepairedCashEntry {
  accountName: string;
  /** `YYYY-MM-DD`. */
  transactionDate: string;
  /** The security's symbol, or `null` for an entry without one. */
  symbol: string | null;
  reason: UnrepairedCashEntryReason;
}

export interface UnrepairedCashEntries {
  /** The full number; `entries` names at most the cap. */
  count: number;
  entries: UnrepairedCashEntry[];
}

/** The most unrepaired entries a restore result names. */
export const MAX_UNREPAIRED_CASH_ENTRIES = 50;

/**
 * Repair the cash side of the restored investment entries an import wrote
 * before issue #2436, and of those an edit has doubled since (issue #3318).
 * The migrations that repaired a database's own rows ran once, long before
 * these arrived; this is the same SQL function
 * (`20261226235838_heal_restored_investment_cash_legs.sql`) for one user.
 *
 * Not a `LEGACY_NORMALIZATIONS` entry: those ask how old the artifact is, and
 * its age says nothing here. A backup taken after an old one was restored
 * carries a current marker and the old rows. The function matches the rows'
 * own shape, so it runs on every restore and finds nothing in a healthy one.
 *
 * It reads the transfer links, so it runs after the deferred foreign keys are
 * back; and it runs before the normalizations, two of which read the cash row
 * an investment row names. Balances are recomputed at the end of the restore
 * either way.
 */
export async function repairImportedCashLegs(
  manager: EntityManager,
  userId: string,
): Promise<UnrepairedCashEntries> {
  const outcomes: Array<{ investment_id: string; outcome: string }> =
    await manager.query(
      `SELECT investment_id, outcome
         FROM heal_imported_investment_cash_legs($1::uuid)`,
      [userId],
    );
  const left = outcomes.filter((row) => row.outcome !== "repaired");
  if (left.length === 0) return { count: 0, entries: [] };

  const named: Array<{
    id: string;
    account_name: string;
    transaction_date: string;
    symbol: string | null;
  }> = await manager.query(
    // Every entry left alone, includes VOID ones: the list says which rows to
    // look at, and sums nothing.
    `SELECT it.id, a.name AS account_name,
            TO_CHAR(it.transaction_date, 'YYYY-MM-DD') AS transaction_date,
            s.symbol
       FROM investment_transactions it
       JOIN accounts a ON a.id = it.account_id
       LEFT JOIN securities s ON s.id = it.security_id
      WHERE it.id = ANY($1::uuid[]) AND it.user_id = $2
      ORDER BY it.transaction_date, a.name, it.id
      LIMIT $3`,
    [left.map((row) => row.investment_id), userId, MAX_UNREPAIRED_CASH_ENTRIES],
  );
  const reasons = new Map(
    left.map((row) => [
      row.investment_id,
      row.outcome as UnrepairedCashEntryReason,
    ]),
  );
  return {
    count: left.length,
    entries: named.map((row) => ({
      accountName: row.account_name,
      transactionDate: row.transaction_date,
      symbol: row.symbol,
      reason: reasons.get(row.id) as UnrepairedCashEntryReason,
    })),
  };
}
