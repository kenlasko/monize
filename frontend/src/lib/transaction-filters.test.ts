import { beforeEach, describe, expect, it } from 'vitest';
import {
  EMPTY_TRANSACTION_FILTERS,
  amountFilterText,
  amountRangeFromSigned,
  clearTransactionFilterStorage,
  filtersFromParams,
  filtersFromStorage,
  filtersToParams,
  registerFiltersFromState,
  rowFilters,
  saveFiltersToStorage,
  tagKeyConditionApplies,
  type TransactionFilterState,
} from './transaction-filters';
import { TransactionStatus } from '@/types/transaction';

const EVERY_FILTER: TransactionFilterState = {
  ...EMPTY_TRANSACTION_FILTERS,
  accountIds: ['a1', 'a2'],
  institutionIds: ['i1'],
  accountTypes: ['SAVINGS'],
  taxAdvantaged: 'no',
  categoryIds: ['c1', 'uncategorized'],
  payeeIds: ['p1'],
  payeeExclude: true,
  tagIds: ['t1'],
  timePeriod: 'custom',
  startDate: '2026-01-01',
  endDate: '2026-01-31',
  search: 'coffee & cake',
  amountFrom: '5',
  amountTo: '20.5',
  amountDirection: 'out',
  statuses: [TransactionStatus.CLEARED],
  originalCurrencyCodes: ['EUR'],
  tagKey: 'trip',
  tagKeyOp: 'contains',
  tagKeyValue: 'rome',
  hasAttachments: 'yes',
};

describe('transaction filters', () => {
  beforeEach(() => localStorage.clear());

  it('survives a reload through the URL', () => {
    const params = new URLSearchParams(filtersToParams(EVERY_FILTER).toString());
    expect(filtersFromParams(params)).toEqual(EVERY_FILTER);
  });

  it('survives the next visit through storage, and Clear forgets it', () => {
    saveFiltersToStorage(EVERY_FILTER);
    expect(filtersFromStorage()).toEqual(EVERY_FILTER);
    clearTransactionFilterStorage();
    expect(filtersFromStorage()).toEqual(EMPTY_TRANSACTION_FILTERS);
  });

  it('reads damaged storage as no filter', () => {
    localStorage.setItem('transactions.filter.accountIds', '{not json');
    localStorage.setItem('transactions.filter.payeeIds', '"p1"');
    localStorage.setItem('transactions.filter.hasAttachments', 'maybe');
    localStorage.setItem('transactions.filter.statuses', '["PAID"]');
    expect(filtersFromStorage()).toEqual(EMPTY_TRANSACTION_FILTERS);
  });

  it.each([
    ['20', '30', { amountFrom: '20', amountTo: '30', amountDirection: 'in' }],
    ['0.01', '', { amountFrom: '0.01', amountTo: '', amountDirection: 'in' }],
    ['-30', '-20', { amountFrom: '20', amountTo: '30', amountDirection: 'out' }],
    ['', '-0.01', { amountFrom: '0.01', amountTo: '', amountDirection: 'out' }],
    // Reaching zero or crossing it, a signed range means nothing a direction can say.
    ['-50', '50', { amountFrom: '-50', amountTo: '50', amountDirection: 'signed' }],
    ['0', '', { amountFrom: '0', amountTo: '', amountDirection: 'signed' }],
    ['', '10', { amountFrom: '', amountTo: '10', amountDirection: 'signed' }],
    ['', '', { amountFrom: '', amountTo: '', amountDirection: 'any' }],
  ])('reads an old signed link from %s to %s as the same rows', (from, to, expected) => {
    expect(amountRangeFromSigned(from, to)).toEqual(expected);
  });

  it('sends a signed range without a direction, so an old link lists what it did', () => {
    const state = filtersFromParams(new URLSearchParams('amountFrom=-50&amountTo=50'));
    expect(registerFiltersFromState(state, undefined)).toMatchObject({
      amountFrom: -50,
      amountTo: 50,
      amountDirection: undefined,
    });
  });

  it('sends "either way" only with a bound, and a direction with or without one', () => {
    const send = (patch: Partial<TransactionFilterState>) =>
      registerFiltersFromState({ ...EMPTY_TRANSACTION_FILTERS, ...patch }, undefined).amountDirection;
    expect(send({})).toBeUndefined();
    expect(send({ amountFrom: '20' })).toBe('any');
    expect(send({ amountDirection: 'out' })).toBe('out');
  });

  it('ignores a contains condition until it has a term', () => {
    const condition = { tagKey: 'trip', tagKeyOp: 'contains' as const, tagKeyValue: ' ' };
    expect(tagKeyConditionApplies(condition)).toBe(false);
    expect(tagKeyConditionApplies({ ...condition, tagKeyValue: 'rome' })).toBe(true);
    expect(tagKeyConditionApplies({ ...condition, tagKeyOp: 'noValue' })).toBe(true);
  });

  it('leaves whose rows they are out of the filters a payee or category figure takes', () => {
    const rows = rowFilters(registerFiltersFromState(EVERY_FILTER, ['a1']));
    for (const name of ['reportSide', 'budgetFloat', 'sankeyFlow', 'categoryIds', 'payeeIds', 'excludePayeeIds']) {
      expect(rows).not.toHaveProperty(name);
    }
    expect(rows).toMatchObject({ accountIds: ['a1'], amountDirection: 'out', hasAttachments: true });
  });
});

describe('amountFilterText', () => {
  it.each([
    [undefined, ''],
    [50, '50'],
    [99999999.99, '99999999.99'],
    [123456789012.34, '123456789012.34'],
    [0.00000005, '0.00000005'],
    [0.123456789, '0.12345679'],
  ])('writes %s as %s', (value, text) => {
    expect(amountFilterText(value)).toBe(text);
  });
});
