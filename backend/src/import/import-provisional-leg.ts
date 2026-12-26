import { LockedTransactionRow, lockTransactionRows } from "../common/db/locks";
import { roundFxRate } from "../common/fx-entry.util";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { assertReconciledRowsMutable } from "../transactions/reconciled-lock.util";
import { ImportContext, updateAccountBalance } from "./import-context";

/**
 * A provisional leg is the importer's estimate of a cross-currency transfer's
 * other side (docs/specs/provisional-amounts.md). This is the one place an
 * account's own file confirms it, for a banking file and an investment file
 * alike; how each finds the leg is its own.
 */

/**
 * The predicate a pending lookup matches a provisional leg with: the column,
 * never the description (design P1).
 */
export const PROVISIONAL_LEG_SQL = "t.amount_is_provisional = true";

/**
 * The rates a transfer's legs hold once both amounts are stated, by the
 * convention every other transfer writer follows (`transfer-leg-columns.ts`):
 * the source leg holds 1 and the destination leg holds destination units per
 * source unit. `null` when either amount is zero: no ratio exists.
 */
export function statedSettlementRates(
  legAmount: number,
  otherAmount: number,
): { legRate: number; otherRate: number } | null {
  const leg = Math.abs(legAmount);
  const other = Math.abs(otherAmount);
  if (!Number.isFinite(other) || other === 0 || leg === 0) return null;
  return legAmount > 0
    ? { legRate: roundFxRate(leg / other), otherRate: 1 }
    : { legRate: 1, otherRate: roundFxRate(other / leg) };
}

/**
 * The status an estimated leg is written with: VOID with the row it is made
 * from (INV-TRANSFER-001), and otherwise uncleared, since its own account's
 * file has not listed it yet. `confirmProvisionalLeg` sets the state that file
 * gives it.
 */
export function estimatedLegStatus(
  status: TransactionStatus,
): TransactionStatus {
  return status === TransactionStatus.VOID
    ? TransactionStatus.VOID
    : TransactionStatus.UNRECONCILED;
}

/**
 * Row-lock transfer legs and the legs they are linked to, in the one order
 * every writer of a transfer takes them (`common/db/locks.ts`): a split parent
 * before any leg, then ascending ids.
 */
export async function lockTransferLegs(
  ctx: Pick<ImportContext, "manager" | "userId">,
  legs: readonly Transaction[],
): Promise<ReadonlyMap<string, LockedTransactionRow>> {
  const rows = legs.flatMap((leg) =>
    leg.linkedTransaction ? [leg, leg.linkedTransaction] : [leg],
  );
  const lock = (split: boolean) =>
    lockTransactionRows(
      ctx.manager,
      rows.filter((row) => !!row.isSplit === split).map((row) => row.id),
      ctx.userId,
    );
  const parents = await lock(true);
  return new Map([...parents, ...(await lock(false))]);
}

/**
 * Write the amount an account's own file states over the estimate `leg` holds:
 * the amount, its flag and its settlement rate go in one update, the link
 * stays, and the balance moves by the difference (INV-FX-010). `leg` carries
 * its `linkedTransaction`.
 *
 * The leg takes the cleared state the file gives it, unless a person has
 * already marked it; a VOID row does not void it. Refused, before anything is
 * written, when it would change a reconciled leg under the strict lock
 * (INV-RECONCILE-001): this one, or the other one when its rate changes.
 */
export async function confirmProvisionalLeg(
  ctx: Pick<ImportContext, "manager" | "userId">,
  leg: Transaction,
  stated: {
    amount: number;
    status: TransactionStatus;
    memo?: string | null;
    payee?: string | null;
    number?: string | null;
    /** The bank id to store, when the leg is to take one. */
    externalId?: string | null;
  },
  /** The leg's account and its money precision. */
  account: { id: string; decimals: number },
): Promise<void> {
  const locked = await lockTransferLegs(ctx, [leg]);
  const held = locked.get(leg.id);
  if (!held) throw new Error("The estimated transfer leg no longer exists");
  const settlement = await confirmedSettlementRates(ctx, leg, stated.amount);
  const other =
    settlement && settlement.otherLegRate !== null
      ? locked.get(settlement.otherLegId)
      : undefined;
  await assertReconciledRowsMutable(
    ctx.manager,
    ctx.userId,
    other ? [held, other] : [held],
  );

  // A VOID leg contributed nothing and still contributes nothing.
  const balanceDiff =
    held.status === TransactionStatus.VOID ? 0 : stated.amount - held.amount;
  const takesStatus =
    held.status === TransactionStatus.UNRECONCILED &&
    stated.status !== TransactionStatus.VOID;

  await ctx.manager.update(Transaction, leg.id, {
    amount: stated.amount,
    amountIsProvisional: false,
    ...(settlement ? { exchangeRate: settlement.confirmedLegRate } : {}),
    ...(takesStatus ? { status: stated.status } : {}),
    description: stated.memo || null,
    payeeName: stated.payee || leg.payeeName,
    referenceNumber: stated.number || leg.referenceNumber,
    ...(stated.externalId ? { externalId: stated.externalId } : {}),
  });

  if (settlement && settlement.otherLegRate !== null) {
    await ctx.manager.update(Transaction, settlement.otherLegId, {
      exchangeRate: settlement.otherLegRate,
    });
  }

  if (balanceDiff !== 0) {
    await updateAccountBalance(
      ctx.manager,
      account.id,
      balanceDiff,
      account.decimals,
    );
  }
}

/**
 * The rates a confirmed leg and its other leg take. Until confirmation the
 * provisional leg carries the market rate its estimate was struck at; left
 * there it would be a plausible and wrong settlement rate (a transfer edit
 * scales a resent amount by the destination leg's rate).
 *
 * The other side is the linked row, or, when that row is a split parent, the
 * split line that points at this leg; a split parent's own rate is not a
 * transfer rate and is left alone. `otherLegRate` is null when there is nothing
 * to write to the other leg. `null` when the other side is unknown or either
 * amount is zero: the stored rates stay as they are.
 */
async function confirmedSettlementRates(
  ctx: Pick<ImportContext, "manager">,
  leg: Transaction,
  confirmedAmount: number,
): Promise<{
  confirmedLegRate: number;
  otherLegId: string;
  otherLegRate: number | null;
} | null> {
  const other = leg.linkedTransaction;
  if (!other) return null;
  const otherAmount = other.isSplit
    ? (
        await ctx.manager.findOne(TransactionSplit, {
          where: { transactionId: other.id, linkedTransactionId: leg.id },
        })
      )?.amount
    : other.amount;
  const rates = statedSettlementRates(confirmedAmount, Number(otherAmount));
  if (!rates) return null;
  return {
    confirmedLegRate: rates.legRate,
    otherLegId: other.id,
    otherLegRate:
      other.isSplit || rates.otherRate === Number(other.exchangeRate)
        ? null
        : rates.otherRate,
  };
}
