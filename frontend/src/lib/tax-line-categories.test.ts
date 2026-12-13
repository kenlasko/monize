import { describe, it, expect } from 'vitest';
import type { Category } from '@/types/category';
import { categoryIdsOnLine, planLineCategoryChanges } from './tax-line-categories';

const cat = (id: string, extra: Partial<Category> = {}) => ({ id, name: id, taxInclude: false, taxLines: [], ...extra }) as Category;
const link = (taxFormId: string, taxFormLineId: string | null, taxFormCopy: string | null = null) => ({
  taxFormId,
  taxFormLineId,
  taxFormCopy,
});

describe('tax-line-categories', () => {
  const categories = [
    cat('onLine', { taxInclude: true, taxLines: [link('f1', 'l1', '2'), link('f2', null)] }),
    cat('onLineTwice', { taxInclude: true, taxLines: [link('f1', 'l1'), link('f1', 'l1', 'Rental')] }),
    cat('formOnly', { taxLines: [link('f1', null)] }),
    cat('none'),
    cat('legacy', { taxLines: undefined }),
  ];

  it('finds the categories with any copy of the line', () => {
    expect(categoryIdsOnLine(categories, 'l1')).toEqual(['onLine', 'onLineTwice']);
    expect(categoryIdsOnLine(categories, 'l9')).toEqual([]);
  });

  it('writes nothing when the selection is what the line has', () => {
    expect(planLineCategoryChanges(categories, 'f1', 'l1', ['onLine', 'onLineTwice'])).toEqual([]);
  });

  it('appends the line to an added category and includes it on tax reports', () => {
    expect(planLineCategoryChanges(categories, 'f1', 'l1', ['onLine', 'onLineTwice', 'formOnly', 'legacy'])).toEqual([
      {
        categoryId: 'formOnly',
        kind: 'added',
        linkCount: 2,
        data: { taxLines: [link('f1', null), link('f1', 'l1')], taxInclude: true },
      },
      { categoryId: 'legacy', kind: 'added', linkCount: 1, data: { taxLines: [link('f1', 'l1')], taxInclude: true } },
    ]);
  });

  it('leaves taxInclude alone on a category already included', () => {
    const [change] = planLineCategoryChanges([cat('in', { taxInclude: true })], 'f1', 'l1', ['in']);
    expect(change.data).toEqual({ taxLines: [link('f1', 'l1')] });
  });

  it('takes every copy of the line off a removed category and keeps its other links', () => {
    expect(planLineCategoryChanges(categories, 'f1', 'l1', [])).toEqual([
      { categoryId: 'onLine', kind: 'removed', linkCount: 1, data: { taxLines: [link('f2', null)] } },
      { categoryId: 'onLineTwice', kind: 'removed', linkCount: 0, data: { taxLines: [] } },
    ]);
  });
});
