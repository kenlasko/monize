import { EntityManager, In, IsNull, Not } from "typeorm";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionStatus } from "../transactions/entities/transaction-status.enum";
import { isReconciledLockEnabled } from "../transactions/reconciled-lock.util";

/**
 * "Backfillable" transactions are the ones that would receive a payee's default
 * category when backfilling: they have no category yet, are not transfers, and
 * are not split parents (whose categories live on the split lines). Limiting to
 * these rows means an existing manual categorization is never overwritten.
 *
 * While the user's reconciled lock is on, a RECONCILED row is left out too:
 * a payee's default category is a recategorization like a rule run, and the
 * rule run skips those rows under the lock (`reconciled_locked`), so the
 * payee path, which the AI and MCP tools steer name variants to, does too.
 */
function backfillableWhere(
  userId: string,
  payeeId: string,
  skipReconciled: boolean,
) {
  return {
    userId,
    payeeId,
    categoryId: IsNull(),
    isTransfer: false,
    isSplit: false,
    ...(skipReconciled ? { status: Not(TransactionStatus.RECONCILED) } : {}),
  };
}

/**
 * Count, per payee, how many transactions a default-category backfill would
 * touch. Returns a map keyed by payee id; payees with zero such transactions
 * are absent from the map. A single grouped query covers every payee.
 */
export async function countUncategorizedTransactionsByPayee(
  manager: EntityManager,
  userId: string,
): Promise<Map<string, number>> {
  const skipReconciled = await isReconciledLockEnabled(manager, userId);
  const query = manager
    .createQueryBuilder(Transaction, "t")
    .select("t.payee_id", "payeeId")
    .addSelect("COUNT(*)", "cnt")
    .where("t.user_id = :userId", { userId })
    .andWhere("t.payee_id IS NOT NULL")
    .andWhere("t.category_id IS NULL")
    .andWhere("t.is_transfer = false")
    .andWhere("t.is_split = false");
  if (skipReconciled) {
    query.andWhere("t.status <> :reconciled", {
      reconciled: TransactionStatus.RECONCILED,
    });
  }
  const rows = await query
    .groupBy("t.payee_id")
    .getRawMany<{ payeeId: string; cnt: string }>();

  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(row.payeeId, parseInt(row.cnt, 10));
  }
  return map;
}

/**
 * Count how many transactions a default-category backfill would touch for ONE
 * payee -- the single-payee form of `countUncategorizedTransactionsByPayee`,
 * for callers (the detail page) that would otherwise pay for a scan across
 * every payee to read one entry.
 */
export async function countUncategorizedTransactionsForPayee(
  manager: EntityManager,
  userId: string,
  payeeId: string,
  accountScope?: readonly string[],
): Promise<number> {
  if (accountScope !== undefined && accountScope.length === 0) return 0;
  const skipReconciled = await isReconciledLockEnabled(manager, userId);
  return manager.count(Transaction, {
    where: {
      ...backfillableWhere(userId, payeeId, skipReconciled),
      ...(accountScope ? { accountId: In([...accountScope]) } : {}),
    },
  });
}

/**
 * Assign `categoryId` to a single payee's backfillable transactions (see
 * `backfillableWhere`). Returns the number of transactions updated. Pass the
 * EntityManager from an active QueryRunner so the backfill joins the caller's
 * transaction.
 */
export async function backfillPayeeCategory(
  manager: EntityManager,
  userId: string,
  payeeId: string,
  categoryId: string,
): Promise<number> {
  const result = await manager.update(
    Transaction,
    backfillableWhere(
      userId,
      payeeId,
      await isReconciledLockEnabled(manager, userId),
    ),
    // category-fit-ok: a payee's default, refused as a Transfer category when set (payees.service.ts)
    { categoryId },
  );
  return result.affected ?? 0;
}

/**
 * "Recategorizable" transactions are every one of a payee's transactions except
 * transfers (whose categorisation is implicit) and split parents (whose
 * categories live on the split lines). Unlike `backfillableWhere`, this includes
 * rows that already have a category, so applying a category overwrites them.
 * A RECONCILED row is left out while the reconciled lock is on, as there.
 */
function recategorizableWhere(
  userId: string,
  payeeId: string,
  skipReconciled: boolean,
) {
  return {
    userId,
    payeeId,
    isTransfer: false,
    isSplit: false,
    ...(skipReconciled ? { status: Not(TransactionStatus.RECONCILED) } : {}),
  };
}

/**
 * Assign `categoryId` to ALL of a single payee's recategorizable transactions
 * (see `recategorizableWhere`), overwriting any existing category. Returns the
 * number of transactions updated. Pass the EntityManager from an active
 * QueryRunner so the update joins the caller's transaction.
 */
export async function applyPayeeCategoryToAll(
  manager: EntityManager,
  userId: string,
  payeeId: string,
  categoryId: string,
): Promise<number> {
  const result = await manager.update(
    Transaction,
    recategorizableWhere(
      userId,
      payeeId,
      await isReconciledLockEnabled(manager, userId),
    ),
    // category-fit-ok: a payee's default, refused as a Transfer category when set (payees.service.ts)
    { categoryId },
  );
  return result.affected ?? 0;
}
