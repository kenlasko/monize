import { describe, it, expect } from 'vitest';
import type { Category } from '@/types/category';
import {
  categoryIdsOnLine,
  planLineCategoryChanges,
  sharedTaxTreatment,
  treatmentsForCategories,
} from './tax-line-categories';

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

  describe('a tax treatment chosen on the line (#3045)', () => {
    const deductible = { taxTreatment: 'DEDUCTIBLE' as const, taxPercentage: 50 };

    it('gives it to an added category with its link', () => {
      expect(planLineCategoryChanges([cat('new')], 'f1', 'l1', ['new'], deductible)).toEqual([
        {
          categoryId: 'new',
          kind: 'added',
          linkCount: 1,
          data: { taxLines: [link('f1', 'l1')], taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxPercentage: 50 },
        },
      ]);
    });

    it('updates a category already on the line only when its treatment differs', () => {
      const same = cat('same', { taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxPercentage: 50, taxLines: [link('f1', 'l1')] });
      const other = cat('other', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 50, taxLines: [link('f1', 'l1')] });
      expect(planLineCategoryChanges([same, other], 'f1', 'l1', ['same', 'other'], deductible)).toEqual([
        { categoryId: 'other', kind: 'updated', linkCount: 1, data: { taxTreatment: 'DEDUCTIBLE', taxPercentage: 50 } },
      ]);
    });

    it('drops the percentage on a treatment that takes none, and "Not set" leaves the inclusion alone', () => {
      const on = cat('on', { taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxPercentage: 50, taxLines: [link('f1', 'l1')] });
      expect(
        planLineCategoryChanges([on], 'f1', 'l1', ['on'], { taxTreatment: 'TAX_PAID', taxPercentage: 50 })[0].data,
      ).toEqual({ taxTreatment: 'TAX_PAID', taxPercentage: null });
      expect(
        planLineCategoryChanges([on], 'f1', 'l1', ['on'], { taxTreatment: null, taxPercentage: null })[0].data,
      ).toEqual({ taxTreatment: null, taxPercentage: null });
    });

    it('leaves each category its own percentage when none is given', () => {
      const credit = cat('c', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15, taxLines: [link('f1', 'l1')] });
      const fifty = cat('d', { taxInclude: true, taxTreatment: 'DEDUCTIBLE', taxPercentage: 50, taxLines: [link('f1', 'l1')] });
      expect(planLineCategoryChanges([credit, fifty], 'f1', 'l1', ['c', 'd'], { taxTreatment: 'DEDUCTIBLE' })).toEqual([
        { categoryId: 'c', kind: 'updated', linkCount: 1, data: { taxTreatment: 'DEDUCTIBLE' } },
      ]);
    });

    it('sends no "Not set" to a category it switches on for tax reports, which the server gives a default', () => {
      expect(
        planLineCategoryChanges([cat('new')], 'f1', 'l1', ['new'], { taxTreatment: null, taxPercentage: null })[0].data,
      ).toEqual({ taxLines: [link('f1', 'l1')], taxInclude: true });
    });

    it('writes no treatment to a removed category', () => {
      const on = cat('on', { taxInclude: true, taxLines: [link('f1', 'l1')] });
      expect(planLineCategoryChanges([on], 'f1', 'l1', [], deductible)[0].data).toEqual({ taxLines: [] });
    });

    it('offers only the treatments every selected category takes', () => {
      const income = cat('inc', { categoryType: 'income' });
      const expense = cat('exp', { categoryType: 'expense' });
      expect(treatmentsForCategories([income, expense], ['exp'])).toEqual([
        'DEDUCTIBLE',
        'CREDIT',
        'TAX_PAID',
        'INFORMATIONAL',
      ]);
      expect(treatmentsForCategories([income, expense], ['inc', 'exp'])).toEqual(['INFORMATIONAL']);
      expect(treatmentsForCategories([income, expense], [])).toEqual([]);
    });

    it('starts at the treatment the selection shares, and keeps each own otherwise', () => {
      const a = cat('a', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15 });
      const b = cat('b', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15 });
      const c = cat('c', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: null });
      const off = cat('o', { taxInclude: false, taxTreatment: 'CREDIT', taxPercentage: 15 });
      const unset = cat('u');
      expect(sharedTaxTreatment([a, b, c], ['a', 'b'])).toEqual({ taxTreatment: 'CREDIT', taxPercentage: 15 });
      expect(sharedTaxTreatment([a, b, c], ['a', 'c'])).toBeNull();
      // A treatment kept while off tax reports (CT-4) still counts.
      expect(sharedTaxTreatment([a, off], ['a', 'o'])).toEqual({ taxTreatment: 'CREDIT', taxPercentage: 15 });
      expect(sharedTaxTreatment([unset], ['u'])).toBeNull();
      expect(sharedTaxTreatment([a], [])).toBeNull();
    });
  });
});
