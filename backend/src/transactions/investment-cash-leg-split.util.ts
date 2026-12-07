import { EntityManager } from "typeorm";
import { lockTransactionRow, lockTransactionRows } from "../common/db/locks";
import { Transaction } from "./entities/transaction.entity";
import { TransactionSplit } from "./entities/transaction-split.entity";
import { SplitKind } from "./entities/split-kind.enum";
import { assertReconciledRowsMutable } from "./reconciled-lock.util";
import {
  LegBalanceWriter,
  removeLockedTransactionLeg,
} from "./remove-transaction-leg";

/**
 * Return an investment's cash leg to a plain row when it carries split lines.
 *
 * The split routes refuse a cash leg now (INV-TRANSFER-001), but a leg split
 * before they did can still exist: a transfer line on it put money in another
 * account that the trade never paid there. Every write of the trade that
 * deletes the leg, moves its figures or crosses its VOID boundary calls this
 * first, so the trade's write never strands a line's leg (deleted with no
 * link), re-totals the leg under lines that no longer add up, or skips the
 * leg because the VOID mirror leaves a split parent alone. The leg keeps its
 * amount; each transfer line's leg is removed and its balance reversed.
 *
 * Inside the caller's transaction, after its lock on the leg (re-entrant
 * here). The line legs are locked and asked the strict reconciled lock
 * before the first delete, so a refusal writes nothing. Returns the accounts
 * whose balances moved, for the caller's post-commit invalidation.
 */
export async function unsplitInvestmentCashLeg(
  m: EntityManager,
  userId: string,
  cashTransactionId: string,
  balances: LegBalanceWriter,
): Promise<string[]> {
  const leg = await lockTransactionRow(m, cashTransactionId, userId);
  if (!leg?.isSplit) return [];

  const lines = await m.find(TransactionSplit, {
    where: { transactionId: cashTransactionId },
    select: ["id", "kind", "transferAccountId", "linkedTransactionId"],
  });
  // An investment line embeds a trade of its own, whose removal is a holdings
  // rebuild this helper does not own: such a leg is left as it is.
  if (lines.some((line) => line.kind === SplitKind.INVESTMENT)) return [];
  const legIds = lines
    .filter((line) => line.transferAccountId && line.linkedTransactionId)
    .map((line) => line.linkedTransactionId as string);
  const lineLegs =
    legIds.length > 0
      ? await lockTransactionRows(m, legIds, userId)
      : new Map<string, never>();
  await assertReconciledRowsMutable(m, userId, [...lineLegs.values()]);

  const moved: string[] = [];
  for (const lineLeg of lineLegs.values()) {
    if (await removeLockedTransactionLeg(m, lineLeg, userId, balances)) {
      moved.push(lineLeg.accountId);
    }
  }
  await m.delete(TransactionSplit, { transactionId: cashTransactionId });
  await m.update(
    Transaction,
    { id: cashTransactionId, userId },
    { isSplit: false },
  );
  return moved;
}
