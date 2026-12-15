import { describe, expect, it } from 'vitest';
import {
  categoryDrill,
  drillFilters,
  hasPlanNode,
  hasUnalignedPlan,
  lastTaxYearStartDay,
  lineDrill,
  missingCurrenciesUnder,
  taxSummaryLeafRows,
  taxSummaryRegisterHref,
} from './tax-summary';
import type { TaxSummaryCategory, TaxSummaryLine, TaxSummaryPlan, TaxSummarySection } from '@/types/built-in-reports';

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
  const line = (categories: TaxSummaryCategory[]) => ({ categories, plans: [] }) as unknown as TaxSummaryLine;
  const year = { startDate: '2026-01-01', endDate: '2026-12-31' };

  it('drills a line on its categories and the tags they all require', () => {
    expect(lineDrill(line([category('a', ['t1']), category('b', ['t1'])]))).toEqual({
      categoryIds: ['a', 'b'],
      tagIds: ['t1'],
      payeeMode: 'any',
      payeeIds: [],
    });
    expect(lineDrill(line([category('a', [])]))).toEqual({
      categoryIds: ['a'],
      tagIds: [],
      payeeMode: 'any',
      payeeIds: [],
    });
  });

  it('withholds a line drill when its categories require different tags', () => {
    expect(lineDrill(line([category('a', ['t1']), category('b', [])]))).toBeNull();
  });

  it('puts the tags in the register href only when there are some', () => {
    expect(taxSummaryRegisterHref(['a'], year, categoryDrill(category('a', ['t1', 't2']))!)).toContain(
      'tagIds=t1%2Ct2',
    );
    expect(taxSummaryRegisterHref(['a'], year, { tagIds: [] })).not.toContain('tagIds');
  });
});

describe('tax summary drills by payee (#3044)', () => {
  const category = (categoryId: string, payeeMode: 'any' | 'only' | 'except', payeeIds: string[]) =>
    ({ categoryId, requiredTagIds: [], payeeMode, payeeIds }) as unknown as TaxSummaryCategory;
  const line = (categories: TaxSummaryCategory[]) => ({ categories, plans: [] }) as unknown as TaxSummaryLine;
  const year = { startDate: '2026-01-01', endDate: '2026-12-31' };

  it('drills only these payees as payeeIds and all-but as excludePayeeIds', () => {
    const only = taxSummaryRegisterHref(['a'], year, drillFilters(categoryDrill(category('a', 'only', ['p1', 'p2']))!));
    expect(only).toContain('payeeIds=p1%2Cp2');
    expect(only).not.toContain('excludePayeeIds');
    const except = taxSummaryRegisterHref(['a'], year, drillFilters(categoryDrill(category('a', 'except', ['p1']))!));
    expect(except).toContain('excludePayeeIds=p1');
    const any = taxSummaryRegisterHref(['a'], year, drillFilters(categoryDrill(category('a', 'any', []))!));
    expect(any).not.toContain('ayeeIds');
  });

  it('withholds a line drill when its categories count different payees', () => {
    expect(lineDrill(line([category('a', 'only', ['p1']), category('b', 'except', ['p1'])]))).toBeNull();
    expect(lineDrill(line([category('a', 'only', ['p1']), category('b', 'only', ['p1'])]))).toMatchObject({
      categoryIds: ['a', 'b'],
      payeeMode: 'only',
      payeeIds: ['p1'],
    });
  });

  it('offers no drill for a category whose links count by different payee rules, nor for its line', () => {
    const mixed = { ...category('a', 'any', []), mixedRules: true } as TaxSummaryCategory;
    expect(categoryDrill(mixed)).toBeNull();
    expect(lineDrill(line([mixed]))).toBeNull();
    expect(lineDrill(line([mixed, category('b', 'any', [])]))).toBeNull();
  });

  it('reads a category from a server without payee rules as any payee', () => {
    const legacy = { categoryId: 'a', requiredTagIds: [] } as unknown as TaxSummaryCategory;
    expect(categoryDrill(legacy)).toMatchObject({ payeeMode: 'any', payeeIds: [] });
  });
});

describe('plan nodes of the summary', () => {
  const plan = (planId: string, aligned: boolean, missingCurrencies: string[] = []) =>
    ({ planId, kindId: 'k', aligned, missingCurrencies }) as TaxSummaryPlan;
  const category = (missingCurrencies: string[]) => ({ categoryId: 'c', missingCurrencies }) as TaxSummaryCategory;
  const line = (categories: TaxSummaryCategory[], plans: TaxSummaryPlan[]) =>
    ({ categories, plans }) as TaxSummaryLine;
  const sectionOf = (lines: TaxSummaryLine[]) =>
    ({ treatment: 'DEDUCTIBLE', forms: [{ lines }] }) as unknown as TaxSummarySection;

  it('gives a line with a plan node no drill, since one filter cannot show a year and a window', () => {
    expect(lineDrill(line([category([])], [plan('p', true)]))).toBeNull();
    expect(lineDrill(line([category([])], []))).not.toBeNull();
  });

  it('collects the missing currencies of plan nodes at every level', () => {
    const l = line([category(['EUR'])], [plan('p', true, ['USD', 'EUR'])]);
    expect(missingCurrenciesUnder(plan('p', true, ['GBP']))).toEqual(['GBP']);
    expect(missingCurrenciesUnder(l)).toEqual(['EUR', 'USD']);
    expect(missingCurrenciesUnder(sectionOf([l]).forms[0])).toEqual(['EUR', 'USD']);
    expect(missingCurrenciesUnder(sectionOf([l]))).toEqual(['EUR', 'USD']);
  });

  it('lists categories then plans of each line, and finds plan nodes and unaligned ones', () => {
    const l = line([category([])], [plan('p1', true), plan('p2', false)]);
    const sections = [sectionOf([l])];
    expect(taxSummaryLeafRows({ sections }).map((row) => row.category?.categoryId ?? row.plan?.planId)).toEqual([
      'c',
      'p1',
      'p2',
    ]);
    expect(hasPlanNode({ sections })).toBe(true);
    expect(hasUnalignedPlan({ sections })).toBe(true);
    expect(hasUnalignedPlan({ sections: [sectionOf([line([], [plan('p1', true)])])] })).toBe(false);
    expect(hasPlanNode({ sections: [sectionOf([line([category([])], [])])] })).toBe(false);
  });
});
