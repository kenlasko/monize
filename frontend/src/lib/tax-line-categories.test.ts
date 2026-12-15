import { describe, it, expect } from 'vitest';
import type { Category, TaxTreatment } from '@/types/category';
import {
  categoryIdsOnLine,
  categoryTaxTreatments,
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

  describe('a tax treatment chosen on the line (#3045, written to the line since #3047)', () => {
    const deductible = { taxTreatment: 'DEDUCTIBLE' as const, taxPercentage: 50 };
    const treated = (
      base: ReturnType<typeof link>,
      taxTreatment: TaxTreatment | null,
      taxPercentage: number | null = null,
    ) => ({ ...base, taxTreatment, taxPercentage });

    it('gives it to the link an added category gets, not to the category', () => {
      expect(planLineCategoryChanges([cat('new')], 'f1', 'l1', ['new'], deductible)).toEqual([
        {
          categoryId: 'new',
          kind: 'added',
          linkCount: 1,
          data: { taxLines: [treated(link('f1', 'l1'), 'DEDUCTIBLE', 50)], taxInclude: true },
        },
      ]);
    });

    it("updates only the category's links to this line, when their treatment differs", () => {
      const same = cat('same', {
        taxInclude: true,
        taxTreatment: 'CREDIT',
        taxLines: [treated(link('f1', 'l1'), 'DEDUCTIBLE', 50)],
      });
      const other = cat('other', {
        taxInclude: true,
        taxTreatment: 'DEDUCTIBLE',
        taxPercentage: 50,
        taxLines: [treated(link('f1', 'l1'), 'CREDIT', 50), treated(link('f2', null), 'INFORMATIONAL')],
      });
      expect(planLineCategoryChanges([same, other], 'f1', 'l1', ['same', 'other'], deductible)).toEqual([
        {
          categoryId: 'other',
          kind: 'updated',
          linkCount: 2,
          data: {
            taxLines: [treated(link('f1', 'l1'), 'DEDUCTIBLE', 50), treated(link('f2', null), 'INFORMATIONAL')],
          },
        },
      ]);
    });

    it('reads a link holding no treatment as its category\'s', () => {
      const follows = cat('f', {
        taxInclude: true,
        taxTreatment: 'DEDUCTIBLE',
        taxPercentage: 50,
        taxLines: [treated(link('f1', 'l1'), null)],
      });
      expect(sharedTaxTreatment([follows], ['f'], 'l1')).toEqual({ taxTreatment: 'DEDUCTIBLE', taxPercentage: 50 });
    });

    it('drops the percentage on a treatment that takes none, and "same as the category" clears the link\'s own', () => {
      const on = cat('on', { taxInclude: true, taxLines: [treated(link('f1', 'l1'), 'DEDUCTIBLE', 50)] });
      expect(
        planLineCategoryChanges([on], 'f1', 'l1', ['on'], { taxTreatment: 'TAX_PAID', taxPercentage: 50 })[0].data,
      ).toEqual({ taxLines: [treated(link('f1', 'l1'), 'TAX_PAID')] });
      expect(
        planLineCategoryChanges([on], 'f1', 'l1', ['on'], { taxTreatment: null, taxPercentage: null })[0].data,
      ).toEqual({ taxLines: [treated(link('f1', 'l1'), null)] });
    });

    it('leaves each link its own percentage when none is given', () => {
      const credit = cat('c', { taxInclude: true, taxLines: [treated(link('f1', 'l1'), 'CREDIT', 15)] });
      const fifty = cat('d', { taxInclude: true, taxLines: [treated(link('f1', 'l1'), 'DEDUCTIBLE', 50)] });
      expect(planLineCategoryChanges([credit, fifty], 'f1', 'l1', ['c', 'd'], { taxTreatment: 'DEDUCTIBLE' })).toEqual([
        { categoryId: 'c', kind: 'updated', linkCount: 1, data: { taxLines: [treated(link('f1', 'l1'), 'DEDUCTIBLE', 15)] } },
      ]);
    });

    it('includes on tax reports a category given a treatment here', () => {
      const off = cat('off', { taxInclude: false, taxLines: [treated(link('f1', 'l1'), 'DEDUCTIBLE', 50)] });
      expect(planLineCategoryChanges([off], 'f1', 'l1', ['off'], deductible)[0].data).toEqual({ taxInclude: true });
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

    it('starts at the treatment the selection shares on the line, and keeps each own otherwise', () => {
      const a = cat('a', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15 });
      const b = cat('b', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: 15 });
      const c = cat('c', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: null });
      const off = cat('o', { taxInclude: false, taxTreatment: 'CREDIT', taxPercentage: 15 });
      const unset = cat('u');
      const onLine = cat('l', {
        taxInclude: true,
        taxTreatment: 'DEDUCTIBLE',
        taxLines: [treated(link('f1', 'l1'), 'CREDIT', 15)],
      });
      // A category not on the line yet: the treatment a new link starts with.
      expect(sharedTaxTreatment([a, b, c], ['a', 'b'], 'l1')).toEqual({ taxTreatment: 'CREDIT', taxPercentage: 15 });
      expect(sharedTaxTreatment([a, b, c], ['a', 'c'], 'l1')).toBeNull();
      // A treatment kept while off tax reports (CT-4) still counts.
      expect(sharedTaxTreatment([a, off], ['a', 'o'])).toEqual({ taxTreatment: 'CREDIT', taxPercentage: 15 });
      // On the line: its link's treatment, not the category's own.
      expect(sharedTaxTreatment([a, onLine], ['a', 'l'], 'l1')).toEqual({ taxTreatment: 'CREDIT', taxPercentage: 15 });
      expect(sharedTaxTreatment([unset], ['u'])).toBeNull();
      expect(sharedTaxTreatment([a], [])).toBeNull();
      // Two copies of the line at two percentages share none.
      const copies = cat('k', {
        taxInclude: true,
        taxTreatment: 'DEDUCTIBLE',
        taxLines: [
          treated(link('f1', 'l1', '1'), 'DEDUCTIBLE', 50),
          treated(link('f1', 'l1', '2'), 'DEDUCTIBLE', 25),
        ],
      });
      expect(sharedTaxTreatment([copies], ['k'], 'l1')).toBeNull();
    });
  });

  describe('categoryTaxTreatments (#3047)', () => {
    it("lists each line's treatment once, its own or the category's", () => {
      const c = cat('c', {
        taxInclude: true,
        taxTreatment: 'DEDUCTIBLE',
        taxPercentage: 50,
        taxLines: [
          { ...link('f1', 'l1'), taxTreatment: 'DEDUCTIBLE', taxPercentage: 30 },
          { ...link('f2', null), taxTreatment: null },
          { ...link('f3', null), taxTreatment: 'DEDUCTIBLE', taxPercentage: 30 },
        ],
      });
      expect(categoryTaxTreatments(c)).toEqual([
        { taxTreatment: 'DEDUCTIBLE', taxPercentage: 30 },
        { taxTreatment: 'DEDUCTIBLE', taxPercentage: 50 },
      ]);
    });

    it("uses the category's own treatment while it is on no line, and nothing off tax reports", () => {
      expect(categoryTaxTreatments(cat('a', { taxInclude: true, taxTreatment: 'CREDIT', taxPercentage: null }))).toEqual([
        { taxTreatment: 'CREDIT', taxPercentage: null },
      ]);
      expect(categoryTaxTreatments(cat('b', { taxInclude: false, taxTreatment: 'CREDIT' }))).toEqual([]);
      expect(categoryTaxTreatments(cat('u', { taxInclude: true }))).toEqual([]);
    });
  });
});
