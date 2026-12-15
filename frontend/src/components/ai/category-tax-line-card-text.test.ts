import { describe, expect, it } from 'vitest';
import { categoryTaxLineCardRows, lineTreatmentText } from './category-tax-line-card-text';

/** Echoes the key and its values, so a row's label and value are both checked. */
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as never;
const text = { t, formatPercent: (value: number) => `${value}%` };

describe('categoryTaxLineCardRows (#3021)', () => {
  const base = {
    name: 'Health: Dental',
    taxFormName: 'T1 General',
    taxLineLabel: '33099 Medical expenses',
    taxFormCopy: null,
  };

  it('shows the category, the line and the tags an added link requires', () => {
    expect(
      categoryTaxLineCardRows({ ...base, categoryTaxLineOp: 'add', requiredTagNames: ['Family', 'Kids'] }, text),
    ).toEqual([
      { label: 'confirmAction.category', value: 'Health: Dental' },
      { label: 'confirmAction.categoryTaxLineChange', value: 'confirmAction.categoryTaxLineOp.add' },
      { label: 'confirmAction.taxFormLine', value: 'T1 General 33099 Medical expenses' },
      { label: 'confirmAction.categoryTaxLineTags', value: 'Family, Kids' },
    ]);
  });

  it('shows an edit of the tags beside the ones required now, none read as every transaction', () => {
    const rows = categoryTaxLineCardRows(
      { ...base, categoryTaxLineOp: 'update', requiredTagNames: [], previousRequiredTagNames: ['Family'] },
      text,
    );
    expect(rows.slice(3)).toEqual([
      { label: 'confirmAction.categoryTaxLineCurrentTags', value: 'Family' },
      { label: 'confirmAction.categoryTaxLineTags', value: 'confirmAction.categoryTaxLineAnyTransaction' },
    ]);
  });

  it('names no tags on a removal, and the form alone when there is no line', () => {
    const rows = categoryTaxLineCardRows(
      { ...base, taxLineLabel: null, categoryTaxLineOp: 'remove', requiredTagNames: ['Family'] },
      text,
    );
    expect(rows.map((row) => row.label)).not.toContain('confirmAction.categoryTaxLineTags');
    expect(rows[2]).toEqual({ label: 'confirmAction.taxFormLine', value: 'T1 General' });
  });

  it('shows a line treatment an edit changes, beside the one it has now (#3047)', () => {
    const rows = categoryTaxLineCardRows(
      {
        ...base,
        categoryTaxLineOp: 'update',
        requiredTagNames: [],
        lineTaxTreatment: 'DEDUCTIBLE',
        lineTaxPercentage: 30,
        previousLineTaxTreatment: null,
        previousLineTaxPercentage: null,
      },
      text,
    );
    expect(rows.slice(-2)).toEqual([
      {
        label: 'confirmAction.categoryTaxLineCurrentTreatment',
        value: 'confirmAction.categoryTaxLineTreatmentFollows',
      },
      {
        label: 'confirmAction.categoryTaxLineTreatment',
        value:
          'confirmAction.categoryTaxLineTreatmentPercent {"treatment":"confirmAction.categoryFields.taxTreatments.DEDUCTIBLE","percent":"30%"}',
      },
    ]);
  });

  it('shows no percentage beside a treatment that takes none', () => {
    expect(lineTreatmentText('INFORMATIONAL', 50, text)).toBe(
      'confirmAction.categoryFields.taxTreatments.INFORMATIONAL',
    );
  });
});

describe('categoryTaxLineCardRows payees (#3044)', () => {
  const base = {
    name: 'Gifts',
    taxFormName: 'T1 General',
    taxLineLabel: '34900 Donations',
    taxFormCopy: null,
    requiredTagNames: [],
  };

  it('names the payees an added link counts', () => {
    const rows = categoryTaxLineCardRows(
      { ...base, categoryTaxLineOp: 'add', payeeMode: 'only', payeeNames: ['Red Cross'] },
      text,
    );
    expect(rows.at(-1)).toEqual({
      label: 'confirmAction.categoryTaxLinePayees',
      value: 'confirmAction.categoryTaxLinePayeeRule.only {"payees":"Red Cross"}',
    });
  });

  it('shows an edit of the payees beside the rule now, any read as any payee', () => {
    const rows = categoryTaxLineCardRows(
      {
        ...base,
        categoryTaxLineOp: 'update',
        payeeMode: 'any',
        payeeNames: [],
        previousPayeeMode: 'except',
        previousPayeeNames: ['Cousin'],
      },
      text,
    );
    expect(rows.slice(-2)).toEqual([
      { label: 'confirmAction.categoryTaxLineCurrentPayees', value: 'confirmAction.categoryTaxLinePayeeRule.except {"payees":"Cousin"}' },
      { label: 'confirmAction.categoryTaxLinePayees', value: 'confirmAction.categoryTaxLineAnyPayee' },
    ]);
  });

  it('adds no payee row for a card from a server without payee rules', () => {
    const rows = categoryTaxLineCardRows({ ...base, categoryTaxLineOp: 'add' }, text);
    expect(rows.map((row) => row.label)).not.toContain('confirmAction.categoryTaxLinePayees');
  });
});
