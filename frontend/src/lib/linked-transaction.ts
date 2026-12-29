import type { Transaction } from '@/types/transaction';

/** The other side of a transfer: the account it is in and the row itself. */
export interface LinkedTransactionTarget {
  accountId: string;
  accountName: string;
  transactionId: string;
  /** This side's signed amount, which says which way the money went. */
  amount: number;
}

/**
 * The counterparts a register row can lead to: a transfer's other leg (for
 * the leg of a split, the split it came from), or one per transfer line of a
 * split. Empty where the row has none, or the payload does not name it. An
 * investment's cash side is not one: its row says "Investment", not a
 * transfer.
 *
 * Whether the reader may open the account is the caller's question
 * (`openableAccountIds` on `TransactionList`).
 */
export function linkedTransactionTargets(tx: Transaction): LinkedTransactionTarget[] {
  if (tx.linkedInvestmentTransactionId) return [];
  if (tx.isTransfer) {
    const account = tx.linkedTransaction?.account;
    if (!account?.id || !tx.linkedTransactionId) return [];
    return [
      {
        accountId: account.id,
        accountName: account.name,
        transactionId: tx.linkedTransactionId,
        amount: Number(tx.amount),
      },
    ];
  }
  if (!tx.isSplit) return [];
  return (tx.splits ?? []).flatMap((split) =>
    split.transferAccount?.id && split.linkedTransactionId
      ? [
          {
            accountId: split.transferAccount.id,
            accountName: split.transferAccount.name,
            transactionId: split.linkedTransactionId,
            amount: Number(split.amount),
          },
        ]
      : [],
  );
}
