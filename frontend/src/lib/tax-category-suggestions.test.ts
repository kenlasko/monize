import { describe, it, expect } from 'vitest';
import { matchesTaxKeywords, suggestTaxCategories } from './tax-category-suggestions';
import type { Category } from '@/types/category';

const cat = (id: string, name: string, extra: Partial<Category> = {}) =>
  ({ id, name, parentId: null, categoryType: 'expense', taxInclude: false, ...extra }) as Category;

describe('matchesTaxKeywords', () => {
  it('matches a keyword anywhere in the name, ignoring case', () => {
    expect(matchesTaxKeywords('Dental Care')).toBe(true);
    expect(matchesTaxKeywords('Kids: Daycare fees')).toBe(true);
    expect(matchesTaxKeywords('Groceries')).toBe(false);
  });
});

describe('suggestTaxCategories', () => {
  it('lists matching expense categories not yet included, by full name, and matches through the parent', () => {
    const rows = suggestTaxCategories([
      cat('1', 'Medical'),
      cat('2', 'Health', { taxInclude: true }),
      cat('3', 'Groceries'),
      cat('4', 'Tuition', { categoryType: 'income' }),
      cat('5', 'Fees', { parentId: '6' }),
      cat('6', 'School'),
    ]);
    expect(rows.map((r) => r.label)).toEqual(['Medical', 'School', 'School: Fees']);
  });

  it('suggests a Transfer category, since RRSP contributions are transfers, and still skips income', () => {
    const rows = suggestTaxCategories([
      cat('1', 'RRSP Contributions', { categoryType: 'transfer' }),
      cat('2', 'Retirement', { categoryType: 'income' }),
    ]);
    expect(rows.map((r) => r.label)).toEqual(['RRSP Contributions']);
  });
});
