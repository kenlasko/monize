import { describe, expect, it } from 'vitest';
import { lastTaxYearStartDay } from './tax-summary';

describe('lastTaxYearStartDay', () => {
  it('is the length of each month, with 29 for February', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(lastTaxYearStartDay)).toEqual([
      31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
    ]);
  });
});
