import { describe, it, expect } from 'vitest';
import {
  contractsToUnits,
  isTradedOption,
  isTradedOptionOnlyAction,
  isTradedOptionTrade,
  optionContractSize,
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
