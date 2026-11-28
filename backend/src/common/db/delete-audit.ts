import { EntityManager } from "typeorm";

/**
 * Switch off the deleted-transactions audit capture for the rest of the
 * caller's transaction (`SET LOCAL` semantics: `set_config(..., true)`).
 *
 * Only for a delete the user asked for as a wipe, where a copy of the rows would
 * contradict the request or the rows come back from elsewhere: the backup
 * restore teardown, the "delete my data" reset and account erasure. Every other
 * delete of a transaction row is recorded by the capture trigger on
 * `transactions` and must stay so (`docs/specs/deleted-transactions-audit.md`).
 */
export async function skipDeleteAudit(manager: EntityManager): Promise<void> {
  await manager.query("SELECT set_config('app.skip_delete_audit', 'on', true)");
}

/** One transfer leg of a split, as an internal replace sees it. */
export interface SplitLeg {
  legId: string;
  accountId: string;
  /** The split line's amount, as the database holds it (text). */
  amount: string;
}

/**
 * The transfer legs the parent's split lines own right now, grouped by account
 * and, inside an account, by amount then id (a split line has no order column, so
 * this is the stable stand-in for line order). Read BEFORE a replace deletes them.
 */
export async function readSplitLegs(
  manager: EntityManager,
  parentId: string,
): Promise<SplitLeg[]> {
  const rows: { leg: string; account: string; amount: string }[] =
    await manager.query(
      `SELECT linked_transaction_id AS leg, transfer_account_id AS account,
            amount::text AS amount
       FROM transaction_splits
      WHERE transaction_id = $1
        AND linked_transaction_id IS NOT NULL AND transfer_account_id IS NOT NULL
      ORDER BY transfer_account_id, amount, id`,
      [parentId],
    );
  return rows.map((r) => ({
    legId: r.leg,
    accountId: r.account,
    amount: r.amount,
  }));
}

/**
 * Mark each old record as superseded by the row that replaced it in the same
 * operation, so the list does not show a replace as a deletion. Capture stays on
 * for every delete; only a record with a partner is marked, and only the owner's
 * own (`user_id`), once (`superseded_by IS NULL`). An old row with no partner is
 * a real deletion and stays unmarked. Runs in the replace's own transaction.
 */
export async function markSuperseded(
  manager: EntityManager,
  userId: string,
  pairs: ReadonlyArray<{ oldId: string; newId: string }>,
): Promise<void> {
  for (const { oldId, newId } of pairs) {
    if (oldId === newId) continue;
    await manager.query(
      `UPDATE deleted_transactions SET superseded_by = $1
        WHERE transaction_id = $2 AND user_id = $3 AND superseded_by IS NULL`,
      [newId, oldId, userId],
    );
  }
}

/**
 * After a split replace has recreated its lines: pair each old transfer leg with
 * a new leg of the same account, the same amount first and then, for what is
 * left, the same account in the order `readSplitLegs` gives, and mark the old
 * records superseded. An edit that changes one line's amount (10 and 50 becoming
 * 55) therefore still pairs the unchanged line with its own leg. Old legs left
 * without a partner (a dropped transfer line) stay deletions.
 */
export async function supersedeReplacedSplitLegs(
  manager: EntityManager,
  userId: string,
  before: readonly SplitLeg[],
  parentId: string,
): Promise<void> {
  if (before.length === 0) return;
  const after = [...(await readSplitLegs(manager, parentId))];
  const pairs: { oldId: string; newId: string }[] = [];
  const unpaired: SplitLeg[] = [];
  const take = (match: (leg: SplitLeg) => boolean): SplitLeg | undefined => {
    const at = after.findIndex(match);
    return at === -1 ? undefined : after.splice(at, 1)[0];
  };
  for (const old of before) {
    const same = take(
      (n) =>
        n.accountId === old.accountId &&
        Number(n.amount) === Number(old.amount),
    );
    if (same) pairs.push({ oldId: old.legId, newId: same.legId });
    else unpaired.push(old);
  }
  for (const old of unpaired) {
    const partner = take((n) => n.accountId === old.accountId);
    if (partner) pairs.push({ oldId: old.legId, newId: partner.legId });
  }
  await markSuperseded(manager, userId, pairs);
}
