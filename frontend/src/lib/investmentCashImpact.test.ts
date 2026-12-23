import { describe, expect, it } from 'vitest';
import {
  computeInvestmentCashImpact,
  isInvestmentActionAllowedInSplit,
  EMBEDDED_INVESTMENT_SPLIT_ACTIONS,
} from './investmentCashImpact';

describe('computeInvestmentCashImpact', () => {
  it('returns -750 for BUY 75 @ $10', () => {
    expect(computeInvestmentCashImpact('BUY', 75, 10, 0)).toBe(-750);
  });

  it('adds commission to BUY total', () => {
    expect(computeInvestmentCashImpact('BUY', 100, 50, 9.99)).toBe(-5009.99);
  });

  it('subtracts commission from SELL', () => {
    expect(computeInvestmentCashImpact('SELL', 100, 50, 9.99)).toBe(4990.01);
  });

  it('takes a cash distribution\'s fees and taxes off its deposit, as the server does', () => {
    // A dividend of 10.00 with 2.50 withheld deposits 7.50.
    expect(computeInvestmentCashImpact('DIVIDEND', 0, 10, 2.5)).toBe(7.5);
    expect(computeInvestmentCashImpact('INTEREST', 0, 10, 2.5)).toBe(7.5);
    expect(computeInvestmentCashImpact('CAPITAL_GAIN_LONG', 4, 2.5, 1.5)).toBe(8.5);
    expect(computeInvestmentCashImpact('RETURN_OF_CAPITAL', 0, 150, 2)).toBe(148);
    // A reinvestment still moves no cash.
    expect(computeInvestmentCashImpact('REINVEST', 1, 50, 7.5)).toBe(0);
  });

  it('treats DIVIDEND with default qty=1', () => {
    expect(computeInvestmentCashImpact('DIVIDEND', 0, 25.5, 0)).toBe(25.5);
    expect(computeInvestmentCashImpact('DIVIDEND', 1, 25.5, 0)).toBe(25.5);
  });

  it('credits a return of capital like a dividend (issue #1800)', () => {
    expect(computeInvestmentCashImpact('RETURN_OF_CAPITAL', 0, 40, 0)).toBe(40);
    expect(isInvestmentActionAllowedInSplit('RETURN_OF_CAPITAL')).toBe(true);
  });

  it('moves each traded-option action as its base does', () => {
    expect(computeInvestmentCashImpact('BUY_TO_OPEN', 2, 3.5, 1)).toBe(-8);
    expect(computeInvestmentCashImpact('SELL_TO_CLOSE', 2, 3.5, 1)).toBe(6);
    expect(computeInvestmentCashImpact('SELL_TO_OPEN', 2, 3.5, 1)).toBe(6);
    expect(computeInvestmentCashImpact('BUY_TO_CLOSE', 2, 3.5, 1)).toBe(-8);
  });

  it('moves each issue #2975 refinement as its base does', () => {
    expect(computeInvestmentCashImpact('SHORT_SELL', 4, 25, 1)).toBe(99);
    expect(computeInvestmentCashImpact('BUY_TO_COVER', 4, 22, 1)).toBe(-89);
    expect(computeInvestmentCashImpact('CAPITAL_GAIN_MEDIUM', 0, 10, 2.5)).toBe(7.5);
    expect(computeInvestmentCashImpact('MISC_INCOME', 0, 10, 0)).toBe(10);
    expect(computeInvestmentCashImpact('REINVEST_CAPITAL_GAIN_MEDIUM', 2, 10, 0)).toBe(0);
  });

  it('pays an other expense\'s charges out of the cash account', () => {
    // Its whole amount is its charge lines; quantity and price play no part.
    expect(computeInvestmentCashImpact('MISC_EXPENSE', 0, 0, 12.5)).toBe(-12.5);
    expect(computeInvestmentCashImpact('MISC_EXPENSE', 3, 7, 12.5)).toBe(-12.5);
  });

  it('moves no cash for an option event', () => {
    for (const action of ['OPTION_GRANT', 'OPTION_VEST', 'OPTION_EXERCISE', 'OPTION_EXPIRE'] as const) {
      expect(computeInvestmentCashImpact(action, 100, 12.5, 0)).toBe(0);
    }
  });

  it('returns 0 for REINVEST', () => {
    expect(computeInvestmentCashImpact('REINVEST', 5, 10, 0)).toBe(0);
  });

  it('returns 0 for share-only actions', () => {
    expect(computeInvestmentCashImpact('ADD_SHARES', 10, 0, 0)).toBe(0);
    expect(computeInvestmentCashImpact('REMOVE_SHARES', 10, 0, 0)).toBe(0);
    expect(computeInvestmentCashImpact('TRANSFER_IN', 10, 5, 0)).toBe(0);
    expect(computeInvestmentCashImpact('SPLIT', 2, 0, 0)).toBe(0);
  });
});

describe('isInvestmentActionAllowedInSplit', () => {
  it('allows the cash-impacting subset', () => {
    EMBEDDED_INVESTMENT_SPLIT_ACTIONS.forEach((a) =>
      expect(isInvestmentActionAllowedInSplit(a)).toBe(true),
    );
  });

  it('allows every refinement its base allows, as the server does', () => {
    (
      ['CAPITAL_GAIN_MEDIUM', 'REINVEST_CAPITAL_GAIN_MEDIUM', 'MISC_INCOME', 'SHORT_SELL', 'BUY_TO_COVER'] as const
    ).forEach((a) => expect(isInvestmentActionAllowedInSplit(a)).toBe(true));
  });

  it('allows an other expense, which is nothing but its charges', () => {
    expect(isInvestmentActionAllowedInSplit('MISC_EXPENSE')).toBe(true);
  });

  it('rejects share-only actions and the option events', () => {
    (
      [
        'ADD_SHARES',
        'REMOVE_SHARES',
        'TRANSFER_IN',
        'SPLIT',
        'OPTION_GRANT',
        'OPTION_VEST',
        'OPTION_EXERCISE',
        'OPTION_EXPIRE',
      ] as const
    ).forEach(
      (a) => expect(isInvestmentActionAllowedInSplit(a)).toBe(false),
    );
  });
});
