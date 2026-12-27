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
