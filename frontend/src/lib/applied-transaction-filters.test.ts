import { describe, expect, it } from 'vitest';
import { appliedFilterNames, withoutFilter } from './applied-transaction-filters';
import { EMPTY_TRANSACTION_FILTERS, type TransactionFilterState } from './transaction-filters';
import { TransactionStatus } from '@/types/transaction';

const state = (patch: Partial<TransactionFilterState>) => ({ ...EMPTY_TRANSACTION_FILTERS, ...patch });

const ONE_EACH: Array<[string, Partial<TransactionFilterState>]> = [
  ['report', { reportSide: 'income' }],
  ['accounts', { accountTypes: ['SAVINGS'] }],
  ['date', { startDate: '2026-01-01', timePeriod: 'custom' }],
  ['amount', { amountDirection: 'out' }],
  ['category', { categoryIds: ['c1'] }],
  ['payee', { payeeIds: ['p1'], payeeExclude: true }],
  ['tags', { tagIds: ['t1'] }],
  ['tagKey', { tagKey: 'trip', tagKeyOp: 'noValue' }],
  ['status', { statuses: [TransactionStatus.VOID] }],
  ['attachments', { hasAttachments: 'no' }],
  ['currency', { originalCurrencyCodes: ['USD'] }],
];

describe('applied transaction filters', () => {
  it.each(ONE_EACH)('names %s, and taking it off clears all of it', (name, patch) => {
    const applied = appliedFilterNames(state(patch), '');
    expect(applied).toEqual([name]);
    expect({ ...state(patch), ...withoutFilter(applied[0]) }).toEqual(EMPTY_TRANSACTION_FILTERS);
  });

  it('counts a filter once however many values it holds, and Show Accounts with the accounts', () => {
    expect(appliedFilterNames(state({ accountIds: ['a', 'b'], categoryIds: ['c', 'd'] }), 'active')).toEqual([
      'accounts',
      'category',
    ]);
    expect(appliedFilterNames(EMPTY_TRANSACTION_FILTERS, 'closed')).toEqual(['accounts']);
  });

  it('has no entry for the search, whose text stays on screen', () => {
    expect(appliedFilterNames(state({ search: 'coffee' }), '')).toEqual([]);
  });
});
