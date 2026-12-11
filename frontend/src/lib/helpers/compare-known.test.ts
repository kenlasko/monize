import { describe, it, expect } from 'vitest';
import { compareKnown } from './compare-known';

describe('compareKnown', () => {
  it('orders numbers by size', () => {
    expect(compareKnown(2, 10)).toBeLessThan(0);
    expect(compareKnown(-5, -50)).toBeGreaterThan(0);
    expect(compareKnown(3, 3)).toBe(0);
  });

  it('orders text case-insensitively with embedded numbers by value', () => {
    expect(compareKnown('apple', 'Banana')).toBeLessThan(0);
    expect(compareKnown('Bill 2', 'Bill 10')).toBeLessThan(0);
    expect(compareKnown('rent', 'Rent')).toBe(0);
  });
});
