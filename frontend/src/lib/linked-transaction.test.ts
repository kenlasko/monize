import { describe, it, expect } from 'vitest';
import type { Transaction } from '@/types/transaction';
import { linkedTransactionTargets } from './linked-transaction';

const tx = (fields: Record<string, unknown>) =>
  ({ id: 't1', amount: '-100.0000', isTransfer: false, isSplit: false, linkedTransactionId: null, ...fields }) as unknown as Transaction;
const account = { id: 'a2', name: 'Savings' };

describe('linkedTransactionTargets', () => {
  it('is a transfer\'s other leg', () => {
    expect(
      linkedTransactionTargets(
        tx({ isTransfer: true, linkedTransactionId: 't2', linkedTransaction: { id: 't2', account } }),
      ),
    ).toEqual([{ accountId: 'a2', accountName: 'Savings', transactionId: 't2', amount: -100 }]);
  });

  it('is one row per transfer line of a split', () => {
    const splits = [
      { id: 's1', amount: '-60', transferAccount: account, linkedTransactionId: 't2' },
      { id: 's2', amount: '-30', transferAccount: null, linkedTransactionId: null },
      { id: 's3', amount: '-10', transferAccount: account, linkedTransactionId: 't3' },
    ];
    expect(linkedTransactionTargets(tx({ isSplit: true, splits }))).toEqual([
      { accountId: 'a2', accountName: 'Savings', transactionId: 't2', amount: -60 },
      { accountId: 'a2', accountName: 'Savings', transactionId: 't3', amount: -10 },
    ]);
    expect(linkedTransactionTargets(tx({ isSplit: true }))).toEqual([]);
  });

  it('is none for a plain row, a counterpart not in the payload, or an investment\'s cash side', () => {
    expect(linkedTransactionTargets(tx({}))).toEqual([]);
    expect(linkedTransactionTargets(tx({ isTransfer: true, linkedTransactionId: 't2' }))).toEqual([]);
    expect(
      linkedTransactionTargets(
        tx({ isTransfer: true, linkedTransaction: { id: 't2', account } }),
      ),
    ).toEqual([]);
    expect(
      linkedTransactionTargets(
        tx({ isTransfer: true, linkedTransactionId: 't2', linkedTransaction: { id: 't2', account }, linkedInvestmentTransactionId: 'i1' }),
      ),
    ).toEqual([]);
  });
});
