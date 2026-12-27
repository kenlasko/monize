import { EntityManager } from "typeorm";
import { SecuritySplit } from "./entities/security-split.entity";

/**
 * A deleted security's split history, kept in the delete's undo record
 * (SSH-6, `docs/specs/security-split-history.md`). The entries cascade away
 * with the security and, unlike its prices, no provider can supply them again.
 */
export type SplitHistorySnapshot = Pick<
  SecuritySplit,
  "id" | "splitDate" | "newShares" | "oldShares" | "source"
>[];

/** Read on the deleting transaction, before the row and its entries go. */
export async function snapshotSplitHistory(
  manager: EntityManager,
  userId: string,
  securityId: string,
): Promise<SplitHistorySnapshot> {
  const splits = await manager.getRepository(SecuritySplit).find({
    where: { userId, securityId },
    order: { splitDate: "ASC" },
  });
  return splits.map(({ id, splitDate, newShares, oldShares, source }) => ({
    id,
    splitDate,
    newShares,
    oldShares,
    source,
  }));
}

/**
 * `snapshot` with the history as it is now, for a replay that is about to
 * remove the security (the redo of its delete, the undo of its creation), so
 * the next replay restores what was there then and not at the first one: a
 * history edit is no action of its own. Null when there is nothing to change.
 *
 * The security is locked as its delete locks it, so an entry being added
 * commits first and is read, or waits for the replay.
 */
export async function withCurrentSplitHistory(
  manager: EntityManager,
  userId: string,
  securityId: string,
  snapshot: Record<string, any> | null,
): Promise<Record<string, any> | null> {
  if (!snapshot) return null;
  const locked = (await manager.query(
    `SELECT id FROM securities WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [securityId, userId],
  )) as unknown[] | undefined;
  if (!locked?.length) return null;
  const splitHistory = await snapshotSplitHistory(manager, userId, securityId);
  if (splitHistory.length === 0 && !snapshot.splitHistory?.length) return null;
  return { ...snapshot, splitHistory };
}

/** Written back after the undo has re-inserted the security. */
export async function restoreSplitHistory(
  manager: EntityManager,
  userId: string,
  securityId: string,
  snapshot: SplitHistorySnapshot | undefined,
): Promise<void> {
  // A record from before the split history existed carries none.
  if (!snapshot?.length) return;
  await manager
    .createQueryBuilder()
    .insert()
    .into(SecuritySplit)
    .values(snapshot.map((split) => ({ ...split, userId, securityId })))
    .orIgnore()
    .execute();
}
