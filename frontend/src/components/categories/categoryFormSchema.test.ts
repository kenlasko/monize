import { describe, expect, it } from 'vitest';
import {
  buildCategorySchema,
  emptyTaxLine,
  taxLinesToFormValues,
  payeeRuleFromSelection,
  toSubmitData,
  type CategoryFormData,
} from './categoryFormSchema';

const values = (over: Partial<CategoryFormData> = {}): CategoryFormData => ({
  name: 'Interest',
  parentId: '',
  description: '',
  color: '',
  icon: '',
  type: 'expense',
  autoSign: null,
  abbreviation: '',
  categoryGroupId: '',
  budgetMark: '',
  taxInclude: true,
  taxTreatment: 'DEDUCTIBLE',
  taxPercentage: '',
  taxLines: [],
  applyTaxToDescendants: false,
  ...over,
});

const row = (
  taxFormId: string,
  taxFormLineId = '',
  taxFormCopy = '',
  requiredTagIds: string[] = [],
  taxTreatment = '',
  taxPercentage = '',
) => ({
  taxFormId,
  taxFormLineId,
  taxFormCopy,
  requiredTagIds,
  taxTreatment,
  taxPercentage,
  payeeMode: 'any' as const,
  payeeIds: [] as string[],
});

describe('category form tax lines (#3016)', () => {
  const schema = buildCategorySchema((key) => key);

  it('accepts several lines on one form and on several', () => {
    const result = schema.safeParse(
      values({ taxLines: [row('f1', 'l1'), row('f1', 'l1', '2'), row('f1'), row('f2', 'l2')] }),
    );
    expect(result.success).toBe(true);
  });

  it('flags a repeat of a form, line and copy on the repeated row, the copy compared trimmed', () => {
    const result = schema.safeParse(values({ taxLines: [row('f1', '', '2'), row('f2'), row('f1', '', ' 2 ')] }));
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['taxLines', 2, 'taxFormId'],
        message: 'validation.taxLineDuplicate',
      }),
    ]);
  });

  it('flags a row with a copy or a line but no form, so nothing typed is lost on save', () => {
    const result = schema.safeParse(values({ taxLines: [row('f1'), row('', '', '2'), row('', 'l1')] }));
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['taxLines', 1, 'taxFormId'], message: 'validation.taxLineNeedsForm' }),
      expect.objectContaining({ path: ['taxLines', 2, 'taxFormId'], message: 'validation.taxLineNeedsForm' }),
    ]);
    // Whitespace alone is no copy.
    expect(schema.safeParse(values({ taxLines: [row('', '', '  ')] })).success).toBe(true);
  });

  it('does not count rows with no form chosen as repeats', () => {
    expect(schema.safeParse(values({ taxLines: [emptyTaxLine(), emptyTaxLine()] })).success).toBe(true);
  });

  it('refuses more than twenty lines, saying so on the list', () => {
    const many = Array.from({ length: 21 }, (_, i) => row(`f${i}`));
    const result = schema.safeParse(values({ taxLines: many }));
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['taxLines'], message: 'validation.taxLinesTooMany' }),
    ]);
  });

  it('refuses more than twenty required tags on a line, with a translated message on its row (#3021)', () => {
    const tags = Array.from({ length: 21 }, (_, i) => `t${i}`);
    const result = schema.safeParse(values({ taxLines: [row('f1', '', '', tags)] }));
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['taxLines', 0, 'requiredTagIds'],
        message: 'validation.taxLineTagsTooMany',
      }),
    ]);
    expect(schema.safeParse(values({ taxLines: [row('f1', '', '', tags.slice(0, 20))] })).success).toBe(true);
  });

  it('submits the chosen rows in order, with blanks as null, and leaves out a row with no form', () => {
    expect(
      toSubmitData(values({ taxLines: [row('f2', 'l2', ' 2 '), emptyTaxLine(), row('f1')] })).taxLines,
    ).toEqual([
      { taxFormId: 'f2', taxFormLineId: 'l2', taxFormCopy: '2', requiredTagIds: [], taxTreatment: null, taxPercentage: null, payeeMode: 'any', payeeIds: [] },
      { taxFormId: 'f1', taxFormLineId: null, taxFormCopy: null, requiredTagIds: [], taxTreatment: null, taxPercentage: null, payeeMode: 'any', payeeIds: [] },
    ]);
  });

  it('loads stored lines as rows and round-trips them unchanged', () => {
    const stored = [
      {
        taxFormId: 'f1',
        taxFormLineId: 'l1',
        taxFormCopy: null,
        requiredTagIds: ['t1'],
        taxTreatment: 'DEDUCTIBLE' as const,
        taxPercentage: 30,
        payeeMode: 'except' as const,
        payeeIds: ['p1'],
      },
      {
        taxFormId: 'f2',
        taxFormLineId: null,
        taxFormCopy: '2',
        requiredTagIds: [],
        taxTreatment: null,
        taxPercentage: null,
        payeeMode: 'any' as const,
        payeeIds: [],
      },
    ];
    const rows = taxLinesToFormValues(stored);
    expect(rows).toEqual([
      { ...row('f1', 'l1', '', ['t1'], 'DEDUCTIBLE', '30'), payeeMode: 'except', payeeIds: ['p1'] },
      row('f2', '', '2'),
    ]);
    expect(toSubmitData(values({ taxLines: rows })).taxLines).toEqual(stored);
    expect(taxLinesToFormValues(undefined)).toEqual([]);
  });

  it('loads a line following its category empty, and sends it back following (#3047)', () => {
    const stored = [
      { taxFormId: 'f1', taxFormLineId: null, taxFormCopy: null, requiredTagIds: [], taxTreatment: null, taxPercentage: null, payeeMode: 'any' as const, payeeIds: [] },
    ];
    const rows = taxLinesToFormValues(stored);
    expect(rows).toEqual([row('f1', '', '', [], '', '')]);
    expect(toSubmitData(values({ taxTreatment: 'CREDIT', taxPercentage: '15', taxLines: rows })).taxLines).toEqual(stored);
  });

  it('submits a percentage only beside a treatment that takes one (#3047)', () => {
    expect(
      toSubmitData(values({ taxLines: [row('f1', '', '', [], 'TAX_PAID', '50'), row('f2', '', '', [], 'CREDIT', '')] }))
        .taxLines.map((line) => [line.taxTreatment, line.taxPercentage]),
    ).toEqual([
      ['TAX_PAID', null],
      ['CREDIT', null],
    ]);
  });

  it('refuses a line percentage out of range', () => {
    const result = schema.safeParse(values({ taxLines: [row('f1', '', '', [], 'DEDUCTIBLE', '150')] }));
    expect(result.success).toBe(false);
  });

  describe('payees (#3044)', () => {
    it('reads the picker: ticked is only, all-except is except, nothing is any', () => {
      expect(payeeRuleFromSelection(['p1'], false)).toEqual({ payeeMode: 'only', payeeIds: ['p1'] });
      expect(payeeRuleFromSelection(['p1'], true)).toEqual({ payeeMode: 'except', payeeIds: ['p1'] });
      expect(payeeRuleFromSelection([], false)).toEqual({ payeeMode: 'any', payeeIds: [] });
      // Select all with nothing unticked stays in the picker's mode until saved.
      expect(payeeRuleFromSelection([], true)).toEqual({ payeeMode: 'except', payeeIds: [] });
    });

    it('saves a mode naming no payee as any', () => {
      const [line] = toSubmitData(values({ taxLines: [{ ...row('f1'), payeeMode: 'except', payeeIds: [] }] })).taxLines!;
      expect(line).toMatchObject({ payeeMode: 'any', payeeIds: [] });
    });

    it('refuses a 51st payee on one line', () => {
      const payees = Array.from({ length: 51 }, (_, i) => `p${i}`);
      const result = schema.safeParse(values({ taxLines: [{ ...row('f1'), payeeMode: 'only', payeeIds: payees }] }));
      expect(result.success).toBe(false);
    });
  });
});
