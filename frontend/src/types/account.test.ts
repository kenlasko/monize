import { describe, it, expect } from 'vitest';
import { isOwedBalance } from './account';

describe('isOwedBalance', () => {
  it('owes a liability type at a debit balance or at zero', () => {
    expect(isOwedBalance('LOAN', -100000)).toBe(true);
    expect(isOwedBalance('CREDIT_CARD', 0)).toBe(true);
  });

  // An overpaid access bond holds the credit; summing it as owed read net
  // worth twice the credit low (issue #2955).
  it('holds a liability type in credit', () => {
    expect(isOwedBalance('MORTGAGE', 50000)).toBe(false);
    expect(isOwedBalance('LINE_OF_CREDIT', 0.01)).toBe(false);
  });

  it('keeps an unknown balance with its type', () => {
    expect(isOwedBalance('LOAN', null)).toBe(true);
    expect(isOwedBalance('SAVINGS', null)).toBe(false);
  });

  it('never owes an asset type, whatever its sign', () => {
    expect(isOwedBalance('CHEQUING', -250)).toBe(false);
    expect(isOwedBalance(undefined, -1)).toBe(false);
  });
});
