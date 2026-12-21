import { describe, it, expect } from 'vitest';
import {
  contractsToUnits,
  isOptionStockLegRow,
  isTradedOption,
  isTradedOptionOnlyAction,
  isTradedOptionTrade,
  optionContractSize,
  optionStockLegAction,
  optionStockLegSummary,
  unitsToContracts,
} from './option-position';

describe('option position helpers', () => {
  it('converts units to contracts and back without drift', () => {
    expect(unitsToContracts(200, 100)).toBe(2);
    expect(contractsToUnits(3, 100)).toBe(300);
    expect(contractsToUnits(0.1 + 0.2, 100)).toBe(30);
    expect(unitsToContracts(150, 100)).toBe(1.5);
    expect(unitsToContracts(-100, 100)).toBe(-1);
  });

  it('takes the contract size from the security, else 100', () => {
    expect(optionContractSize({ contractSize: 10 })).toBe(10);
    expect(optionContractSize({ contractSize: null })).toBe(100);
    expect(optionContractSize({ contractSize: 0 })).toBe(100);
    expect(optionContractSize(undefined)).toBe(100);
  });

  it('is a traded option only for the OPTION type, not an employee option', () => {
    expect(isTradedOption({ securityType: 'OPTION' })).toBe(true);
    expect(isTradedOption({ securityType: 'EMPLOYEE_OPTION' })).toBe(false);
    expect(isTradedOption({ securityType: 'STOCK' })).toBe(false);
    expect(isTradedOption(null)).toBe(false);
  });

  it('names the option trades and the expiry', () => {
    expect(isTradedOptionTrade('SELL_TO_OPEN')).toBe(true);
    expect(isTradedOptionTrade('EXPIRATION')).toBe(false);
    expect(isTradedOptionOnlyAction('EXPIRATION')).toBe(true);
    expect(isTradedOptionOnlyAction('BUY')).toBe(false);
    expect(isTradedOptionOnlyAction('OPTION_EXPIRE')).toBe(false);
  });
});

describe('exercise and assignment (docs/specs/stock-options.md, 6.3)', () => {
  it('is offered only on a traded option', () => {
    expect(isTradedOptionOnlyAction('EXERCISE')).toBe(true);
    expect(isTradedOptionOnlyAction('ASSIGNMENT')).toBe(true);
    expect(isTradedOptionTrade('EXERCISE')).toBe(false);
  });

  it('writes a BUY for a long call or a written put, a SELL for the others', () => {
    expect(optionStockLegAction('EXERCISE', 'CALL')).toBe('BUY');
    expect(optionStockLegAction('ASSIGNMENT', 'PUT')).toBe('BUY');
    expect(optionStockLegAction('EXERCISE', 'PUT')).toBe('SELL');
    expect(optionStockLegAction('ASSIGNMENT', 'CALL')).toBe('SELL');
    expect(optionStockLegAction('EXERCISE', null)).toBeNull();
    expect(optionStockLegAction('BUY', 'CALL')).toBeNull();
  });

  it('works the cash as the strike times the units, the commission on the paying side', () => {
    // Table C: a long call at 60, 1 contract of 100, commission 1.30.
    const buy = optionStockLegSummary({
      action: 'EXERCISE', right: 'CALL', units: 100, strike: 60, commission: 1.3,
    });
    expect(buy).toEqual({ stockAction: 'BUY', units: 100, strike: 60, cash: -6001.3 });
    const sell = optionStockLegSummary({
      action: 'ASSIGNMENT', right: 'CALL', units: 100, strike: 60, commission: 1.3,
    });
    expect(sell.cash).toBe(5998.7);
  });

  it('leaves the cash unknown without a strike or a right, never a guess', () => {
    expect(
      optionStockLegSummary({ action: 'EXERCISE', right: 'CALL', units: 100, strike: null, commission: 0 }).cash,
    ).toBeNull();
    expect(
      optionStockLegSummary({ action: 'EXERCISE', right: null, units: 100, strike: 60, commission: 0 }).cash,
    ).toBeNull();
  });

  it('knows the stock row of an exercise by the server mark and its link, not by a transfer', () => {
    const leg = { linkedTransactionId: 'x', exerciseLeg: true };
    expect(isOptionStockLegRow({ ...leg, action: 'BUY' })).toBe(true);
    expect(isOptionStockLegRow({ ...leg, action: 'SELL' })).toBe(true);
    expect(isOptionStockLegRow({ ...leg, action: 'BUY', linkedTransactionId: null })).toBe(false);
    expect(isOptionStockLegRow({ ...leg, action: 'TRANSFER_IN' })).toBe(false);
    // The withholding an employee sell to cover writes beside its stock rows.
    expect(isOptionStockLegRow({ ...leg, action: 'MISC_EXPENSE' })).toBe(true);
    expect(isOptionStockLegRow({ ...leg, action: 'MISC_EXPENSE', linkedTransactionId: null })).toBe(false);
  });

  it('never reads a linked trade as a stock row without the server mark', () => {
    // KMyMoney's import links a BUY or SELL to its accrued-interest INTEREST
    // row: no exerciseLeg, so it stays an ordinary, editable trade.
    expect(isOptionStockLegRow({ action: 'BUY', linkedTransactionId: 'interest' })).toBe(false);
    expect(
      isOptionStockLegRow({ action: 'SELL', linkedTransactionId: 'interest', exerciseLeg: false }),
    ).toBe(false);
  });
});
