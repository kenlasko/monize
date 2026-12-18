import { TransactionStatus } from "./entities/transaction-status.enum";

/**
 * The values of a transaction delivery matching reads (docs/specs/
 * delivery-tracking.md section 6): its date for the candidate windows, its
 * payee for strategy 4, its Ref # for strategy 3, and the two exclusions of
 * `linkableTransactionSql` a write can change (a transfer, VOID).
 */
export interface DeliveryMatchedValues {
  transactionDate: string;
  payeeId: string | null;
  payeeName: string | null;
  referenceNumber: string | null;
  status: TransactionStatus | string | null;
  isTransfer: boolean;
}

/**
 * Whether the row may be named for an email as far as its own values say:
 * not a transfer and not VOID. The third exclusion, an investment row, is a
 * row of `investment_transactions` and is the caller's to ask.
 */
export function isLinkableForDelivery(row: DeliveryMatchedValues): boolean {
  return !row.isTransfer && row.status !== TransactionStatus.VOID;
}

function day(row: DeliveryMatchedValues): string {
  return String(row.transactionDate).slice(0, 10);
}

/** The dates a create rematches around: the new row's, when it is linkable. */
export function rematchDatesForCreate(
  created: DeliveryMatchedValues,
): string[] {
  return isLinkableForDelivery(created) ? [day(created)] : [];
}

/**
 * The dates an edit rematches around: none unless a value matching reads
 * changed (a value difference, not a field a form resent), else the date of
 * each side that was linkable. The side before matters too: a row leaving the
 * candidates (voided, redated) can end the ambiguity strategy 4 refused.
 */
export function rematchDatesForUpdate(
  before: DeliveryMatchedValues,
  after: DeliveryMatchedValues,
): string[] {
  const changed =
    day(before) !== day(after) ||
    (before.payeeId ?? null) !== (after.payeeId ?? null) ||
    (before.payeeName ?? null) !== (after.payeeName ?? null) ||
    (before.referenceNumber ?? null) !== (after.referenceNumber ?? null) ||
    isLinkableForDelivery(before) !== isLinkableForDelivery(after);
  if (!changed) return [];
  const dates = new Set<string>();
  if (isLinkableForDelivery(before)) dates.add(day(before));
  if (isLinkableForDelivery(after)) dates.add(day(after));
  return [...dates];
}
