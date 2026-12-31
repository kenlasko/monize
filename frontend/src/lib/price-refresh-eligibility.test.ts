import { describe, expect, it } from 'vitest';
import { canRefreshPrice } from './price-refresh-eligibility';

describe('canRefreshPrice', () => {
  const stock = { isActive: true, skipPriceUpdates: false, securityType: 'STOCK' };

  it.each([
    ['an active stock', stock, true],
    ['a security of no stated type', { ...stock, securityType: null }, true],
    ['an inactive one', { ...stock, isActive: false }, false],
    ['one with updates switched off', { ...stock, skipPriceUpdates: true }, false],
    ['a GIC, though its switch is off (INV-GIC-003)', { ...stock, securityType: 'GIC' }, false],
  ])('%s', (_name, security, expected) => {
    expect(canRefreshPrice(security)).toBe(expected);
  });
});
