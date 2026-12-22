import { TransactionStatus, type Transaction } from "@/types/transaction";

type OwnershipFields = Pick<Transaction, "userId">;

/**
 * Whether a row is the signed-in reader's own: a link is private to the person,
 * so it shows on neither a delegate's screen nor another owner's joint row.
 * With no signed-in identity known, ownership is not decided here and the
 * server's refusal stands.
 */
export function isOwnTransaction(
  transaction: OwnershipFields,
  userId: string | null,
  actingAsUserId: string | null,
): boolean {
  return (
    actingAsUserId === null &&
    (userId === null || !transaction.userId || transaction.userId === userId)
  );
}

/**
 * Whether a saved row may be offered a link (docs/future-plans/shared-expense-links.md
 * section 5): an affordance only, the server checks the same rules again. A
 * reconciled, cleared, split or foreign-currency row is allowed; a link changes
 * nothing on it. A row already linked is not offered a second one.
 */
export function canLinkSharedExpense(
  transaction: Pick<
    Transaction,
    | "userId"
    | "isTransfer"
    | "linkedInvestmentTransactionId"
    | "parentTransactionId"
    | "status"
    | "isVoid"
    | "sharedExpensePostingId"
    | "amount"
    | "sharedLink"
  >,
  userId: string | null,
  actingAsUserId: string | null,
): boolean {
  return (
    isOwnTransaction(transaction, userId, actingAsUserId) &&
    !transaction.sharedLink &&
    !transaction.isTransfer &&
    !transaction.linkedInvestmentTransactionId &&
    !transaction.parentTransactionId &&
    transaction.status !== TransactionStatus.VOID &&
    !transaction.isVoid &&
    !transaction.sharedExpensePostingId &&
    Number(transaction.amount) !== 0
  );
}

/** The shared entry a link points at: the group page, with the entry open. */
export function sharedEntryHref(groupId: string, entryId: string): string {
  return `/shared-expenses/${groupId}?entry=${entryId}`;
}

/** Where a transaction is split with people: create an entry, or link to one. */
export function shareTransactionHref(transactionId: string): string {
  return `/shared-expenses/from-transaction/${transactionId}`;
}
