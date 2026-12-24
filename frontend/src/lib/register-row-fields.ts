import type { RegisterRowFields, Transaction } from '@/types/transaction';

/** Every field, as a record, so one added to `RegisterRowFields` must be named here. */
const REGISTER_ROW_FIELDS: Record<keyof RegisterRowFields, true> = {
  linkedInvestmentTransactionId: true,
  attachmentCount: true,
  warrantyCount: true,
  deliveryStatus: true,
  deliveryCount: true,
  deliveryDeliveredCount: true,
  sharedLink: true,
  reportingCurrencyCode: true,
  reportAmount: true,
  reportingRate: true,
};

/**
 * A row answered by a single-row endpoint, with the register's own fields taken
 * from the row it replaces. The status endpoint returns the plain transaction;
 * without this its attachment count, delivery badge and shared badge vanish
 * until the next refetch. A field the answer does carry wins, `null` included.
 */
export function withRegisterRowFields(updated: Transaction, row: Transaction): Transaction {
  const missing = Object.keys(REGISTER_ROW_FIELDS).filter(
    (key) => updated[key as keyof RegisterRowFields] === undefined,
  );
  return {
    ...updated,
    ...Object.fromEntries(missing.map((key) => [key, row[key as keyof RegisterRowFields]])),
  };
}
