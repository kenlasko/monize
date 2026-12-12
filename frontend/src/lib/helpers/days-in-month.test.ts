import { describe, it, expect } from 'vitest';
import { daysInMonth } from './days-in-month';

describe('daysInMonth', () => {
  it('counts each month, leap Februaries included', () => {
    expect(daysInMonth(2026, 1)).toBe(31);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
});
