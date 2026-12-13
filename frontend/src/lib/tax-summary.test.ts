import { describe, expect, it } from 'vitest';
import { categoryDrill, lastTaxYearStartDay, lineDrill, taxSummaryRegisterHref } from './tax-summary';
import type { TaxSummaryCategory, TaxSummaryLine } from '@/types/built-in-reports';

describe('lastTaxYearStartDay', () => {
  it('is the length of each month, with 29 for February', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(lastTaxYearStartDay)).toEqual([
      31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
    ]);
  });
});

describe('tax summary drills (#3021)', () => {
  const category = (categoryId: string, requiredTagIds: string[]) =>
    ({ categoryId, requiredTagIds }) as TaxSummaryCategory;
  const line = (categories: TaxSummaryCategory[]) => ({ categories }) as TaxSummaryLine;
  const year = { startDate: '2026-01-01', endDate: '2026-12-31' };

  it('drills a line on its categories and the tags they all require', () => {
    expect(lineDrill(line([category('a', ['t1']), category('b', ['t1'])]))).toEqual({
      categoryIds: ['a', 'b'],
      tagIds: ['t1'],
    });
    expect(lineDrill(line([category('a', [])]))).toEqual({ categoryIds: ['a'], tagIds: [] });
  });

  it('withholds a line drill when its categories require different tags', () => {
    expect(lineDrill(line([category('a', ['t1']), category('b', [])]))).toBeNull();
  });

  it('puts the tags in the register href only when there are some', () => {
    expect(taxSummaryRegisterHref(['a'], year, categoryDrill(category('a', ['t1', 't2'])))).toContain(
      'tagIds=t1%2Ct2',
    );
    expect(taxSummaryRegisterHref(['a'], year, { tagIds: [] })).not.toContain('tagIds');
  });
});
