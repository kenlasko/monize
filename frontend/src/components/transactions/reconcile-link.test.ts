import { describe, it, expect } from 'vitest';
import type { Account } from '@/types/account';
import { reconcileHrefFor } from './reconcile-link';

function account(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1',
    accountSubType: null,
    isClosed: false,
    isJoint: false,
    ...overrides,
  } as Account;
}

describe('reconcileHrefFor', () => {
  it('opens the Reconcile screen with no account when the register is not narrowed to one', () => {
    expect(reconcileHrefFor(undefined)).toBe('/reconcile');
  });

  it('preselects the one account the register is narrowed to', () => {
    expect(reconcileHrefFor(account())).toBe('/reconcile?accountId=acc-1');
  });

  it('does not preselect a brokerage, which has no ledger to reconcile', () => {
    expect(reconcileHrefFor(account({ accountSubType: 'INVESTMENT_BROKERAGE' }))).toBe('/reconcile');
  });

  it('does not preselect a joint account, which only its owner reconciles', () => {
    expect(reconcileHrefFor(account({ isJoint: true }))).toBe('/reconcile');
  });

  it('does not preselect a closed account', () => {
    expect(reconcileHrefFor(account({ isClosed: true }))).toBe('/reconcile');
  });
});
