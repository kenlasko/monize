import { describe, it, expect } from 'vitest';
import { nextLiabilityEntry } from './liability-sign';

describe('nextLiabilityEntry', () => {
  it('passes the entry through for a non-liability account', () => {
    expect(nextLiabilityEntry(undefined, 100, false)).toBe(100);
    expect(nextLiabilityEntry(100, -100, false)).toBe(-100);
  });

  it('negates a positive entry for a liability', () => {
    expect(nextLiabilityEntry(undefined, 1234.56, true)).toBe(-1234.56);
    expect(nextLiabilityEntry(-5, 10, true)).toBe(-10);
  });

  it('keeps a negative entry for a liability', () => {
    expect(nextLiabilityEntry(undefined, -50, true)).toBe(-50);
  });

  it('keeps a sign flip of the same absolute value', () => {
    expect(nextLiabilityEntry(-100, 100, true)).toBe(100);
    expect(nextLiabilityEntry(100, -100, true)).toBe(-100);
  });

  it('leaves an emptied field undefined', () => {
    expect(nextLiabilityEntry(-5, undefined, true)).toBeUndefined();
  });

  it('stores zero, including negative zero, as plain 0', () => {
    expect(Object.is(nextLiabilityEntry(5, -0, true), 0)).toBe(true);
    expect(Object.is(nextLiabilityEntry(5, -0, false), 0)).toBe(true);
  });
});
