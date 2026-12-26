import { roundFxRate } from "../common/fx-entry.util";
import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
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
 * Write the amount an account's own file states over the estimate `leg` holds:
 * the amount, its flag and its settlement rate go in one update, the link
 * stays, and the balance moves by the difference (INV-FX-010). `leg` carries
 * its `linkedTransaction`.
 */
export async function confirmProvisionalLeg(
  ctx: Pick<ImportContext, "manager">,
  leg: Transaction,
  stated: {
    amount: number;
    memo?: string | null;
    payee?: string | null;
    number?: string | null;
    /** The bank id to store, when the leg is to take one. */
    externalId?: string | null;
    /** The leg's status from now on, on its side of VOID; absent keeps it. */
    status?: TransactionStatus;
  },
  /** The leg's account and its money precision. */
  account: { id: string; decimals: number },
): Promise<void> {
  // A VOID leg contributed nothing and still contributes nothing.
  const balanceDiff =
    leg.status === TransactionStatus.VOID
      ? 0
      : stated.amount - Number(leg.amount);

  const settlement = await confirmedSettlementRates(ctx, leg, stated.amount);
  await ctx.manager.update(Transaction, leg.id, {
    amount: stated.amount,
    amountIsProvisional: false,
    ...(settlement ? { exchangeRate: settlement.confirmedLegRate } : {}),
    description: stated.memo || null,
    payeeName: stated.payee || leg.payeeName,
    referenceNumber: stated.number || leg.referenceNumber,
    ...(stated.externalId ? { externalId: stated.externalId } : {}),
    ...(stated.status ? { status: stated.status } : {}),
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
 * transfer rate and is left alone (`otherLegRate` null). `null` when the other
 * side is unknown or either amount is zero: the stored rates stay as they are.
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
    otherLegRate: other.isSplit ? null : rates.otherRate,
  };
}
