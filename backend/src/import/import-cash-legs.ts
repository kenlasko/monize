import {
  Transaction,
  TransactionStatus,
} from "../transactions/entities/transaction.entity";
import { ImportContext, updateAccountBalance } from "./import-context";

/** One leg of an investment file's cash transfer, or a plain cash row of one. */
export interface CashLeg {
  accountId: string;
  currencyCode: string;
  /** The money precision of `currencyCode`. */
  decimals: number;
  amount: number;
  status: TransactionStatus;
  payeeName: string | null;
  description: string | null;
}

/** Write a cash row and move its account's balance; answers the row's id. */
export async function writeCashLeg(
  ctx: ImportContext,
  date: string,
  leg: CashLeg,
  columns: Partial<Transaction>,
): Promise<string> {
  const saved = await ctx.manager.save(
    ctx.manager.create(Transaction, {
      userId: ctx.userId,
      accountId: leg.accountId,
      transactionDate: date,
      amount: leg.amount,
      payeeName: leg.payeeName,
      description: leg.description,
      status: leg.status,
      currencyCode: leg.currencyCode,
      ...columns,
    }),
  );
  // A VOID row moves no balance (INV-TRANSFER-001), but still takes the
  // closed-account refusal the call makes.
  await updateAccountBalance(
    ctx.manager,
    leg.accountId,
    leg.status === TransactionStatus.VOID ? 0 : leg.amount,
    leg.decimals,
  );
  return saved.id;
}

/** Write a transfer's other leg and link the two both ways. */
export async function writeLinkedLeg(
  ctx: ImportContext,
  date: string,
  ownId: string,
  leg: CashLeg,
  columns: Partial<Transaction>,
): Promise<void> {
  ctx.affectedAccountIds.add(leg.accountId);
  const linkedId = await writeCashLeg(ctx, date, leg, {
    ...columns,
    isTransfer: true,
    linkedTransactionId: ownId,
  });
  await ctx.manager.update(Transaction, ownId, {
    linkedTransactionId: linkedId,
  });
}
