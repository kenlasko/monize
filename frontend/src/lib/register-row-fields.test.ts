import { describe, expect, it } from 'vitest';
import { TransactionStatus, type RegisterRowFields, type Transaction } from '@/types/transaction';
import { withRegisterRowFields } from './register-row-fields';

const registerFields: Required<RegisterRowFields> = {
  linkedInvestmentTransactionId: 'inv-1',
  attachmentCount: 2,
  warrantyCount: 1,
  deliveryStatus: 'in_transit',
  deliveryCount: 2,
  deliveryDeliveredCount: 1,
  sharedLink: { id: 'l', groupId: 'g', entryId: 'e', title: 'Dinner' },
  reportingCurrencyCode: 'CAD',
  reportAmount: -5,
  reportingRate: 1.35,
};
const row = { id: 'tx-1', status: TransactionStatus.UNRECONCILED, ...registerFields } as Transaction;

describe('withRegisterRowFields', () => {
  it("keeps every field the list added, under the answer's own values", () => {
    const answer = { id: 'tx-1', status: TransactionStatus.CLEARED } as Transaction;
    expect(withRegisterRowFields(answer, row)).toEqual({
      id: 'tx-1',
      status: TransactionStatus.CLEARED,
      ...registerFields,
    });
  });

  it('lets a field the answer carries win, a null or a zero included', () => {
    const answer = { id: 'tx-1', deliveryStatus: null, deliveryCount: 0 } as Transaction;
    expect(withRegisterRowFields(answer, row)).toMatchObject({
      deliveryStatus: null,
      deliveryCount: 0,
      attachmentCount: 2,
    });
  });
});
