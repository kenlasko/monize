import { describe, it, expect } from 'vitest';
import type { Account } from '@/types/account';
import type { Transaction } from '@/types/transaction';
import {
  inlineEntryRefusal,
  moneyInlineGrid,
  newEntryAtBottom,
  transferChoice,
  transferChoiceAccount,
} from './inline-entry';

const account = (id: string, extra: Partial<Account> = {}) => ({ id, currencyCode: 'CAD', ...extra }) as Account;
const accounts = [account('a1'), account('a2'), account('joint', { isJoint: true })];
const row = (extra: Partial<Transaction> = {}) =>
  ({ id: 't1', accountId: 'a1', currencyCode: 'CAD', isTransfer: false, originalCurrencyCode: null, ...extra }) as Transaction;

describe('inlineEntryRefusal', () => {
  it('lets a plain row, a split and a same-currency transfer edit inline', () => {
    expect(inlineEntryRefusal(row(), accounts)).toBeNull();
    expect(inlineEntryRefusal(row({ isSplit: true }), accounts)).toBeNull();
    const linked = { id: 't2', accountId: 'a2', currencyCode: 'CAD', isSplit: false } as Transaction;
    expect(inlineEntryRefusal(row({ isTransfer: true, linkedTransactionId: 't2', linkedTransaction: linked }), accounts)).toBeNull();
  });

  it('sends what the line cannot hold to the full form', () => {
    expect(inlineEntryRefusal(row({ linkedInvestmentTransactionId: 'i1' }), accounts)).toBe('investment');
    expect(inlineEntryRefusal(row({ sharedExpensePostingId: 's1' }), accounts)).toBe('shared');
    expect(inlineEntryRefusal(row({ accountId: 'joint' }), accounts)).toBe('jointAccount');
    expect(inlineEntryRefusal(row({ originalCurrencyCode: 'USD' }), accounts)).toBe('foreignEntry');
    const usd = { id: 't2', accountId: 'a2', currencyCode: 'USD', isSplit: false } as Transaction;
    expect(inlineEntryRefusal(row({ isTransfer: true, linkedTransactionId: 't2', linkedTransaction: usd }), accounts)).toBe(
      'crossCurrencyTransfer',
    );
  });

  it('keeps a split-transfer leg and a cross-owner leg off the line', () => {
    const splitLeg = { id: 't2', accountId: 'a2', currencyCode: 'CAD', isSplit: true } as Transaction;
    expect(inlineEntryRefusal(row({ isTransfer: true, linkedTransactionId: 't2', linkedTransaction: splitLeg }), accounts)).toBe(
      'lockedTransfer',
    );
    const unseen = row({ isTransfer: true, linkedTransactionId: 't2', linkedTransaction: null });
    expect(inlineEntryRefusal(unseen, accounts)).toBe('lockedTransfer');
    const otherOwner = { id: 't2', accountId: 'not-mine', currencyCode: 'CAD', isSplit: false } as Transaction;
    expect(inlineEntryRefusal(row({ isTransfer: true, linkedTransactionId: 't2', linkedTransaction: otherOwner }), accounts)).toBe(
      'lockedTransfer',
    );
  });
});

describe('moneyInlineGrid', () => {
  it('places each field under its register column', () => {
    expect(
      moneyInlineGrid({ selectionMode: false, showAccount: false, showNum: true, showStatus: true, showRunningBalance: true }),
    ).toEqual({ account: null, num: 1, date: 2, payee: 3, payment: 5, deposit: 6, leadEnd: 3, end: 9 });
    expect(
      moneyInlineGrid({ selectionMode: true, showAccount: true, showNum: false, showStatus: false, showRunningBalance: false }),
    ).toEqual({ account: 2, num: null, date: 3, payee: 4, payment: 5, deposit: 6, leadEnd: 4, end: 8 });
  });
});

describe('newEntryAtBottom', () => {
  it('puts a new line where a row dated today sorts', () => {
    expect(newEntryAtBottom({ field: 'date', direction: 'asc' })).toBe(true);
    expect(newEntryAtBottom({ field: 'date', direction: 'desc' })).toBe(false);
    expect(newEntryAtBottom({ field: 'payee', direction: 'asc' })).toBe(false);
    expect(newEntryAtBottom(undefined)).toBe(false);
  });
});

describe('transfer choices', () => {
  it('round-trips an account through the Category picker', () => {
    expect(transferChoiceAccount(transferChoice('a2'))).toBe('a2');
    expect(transferChoiceAccount('cat-1')).toBeNull();
  });
});
