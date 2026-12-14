import { describe, expect, it } from 'vitest';
import { categoryTaxLineCardRows } from './category-tax-line-card-text';

/** Echoes the key and its values, so a row's label and value are both checked. */
const t = ((key: string) => key) as never;

describe('categoryTaxLineCardRows (#3021)', () => {
  const base = {
    name: 'Health: Dental',
    taxFormName: 'T1 General',
    taxLineLabel: '33099 Medical expenses',
    taxFormCopy: null,
  };

  it('shows the category, the line and the tags an added link requires', () => {
    expect(
      categoryTaxLineCardRows({ ...base, categoryTaxLineOp: 'add', requiredTagNames: ['Family', 'Kids'] }, t),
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
      t,
    );
    expect(rows.slice(3)).toEqual([
      { label: 'confirmAction.categoryTaxLineCurrentTags', value: 'Family' },
      { label: 'confirmAction.categoryTaxLineTags', value: 'confirmAction.categoryTaxLineAnyTransaction' },
    ]);
  });

  it('names no tags on a removal, and the form alone when there is no line', () => {
    const rows = categoryTaxLineCardRows(
      { ...base, taxLineLabel: null, categoryTaxLineOp: 'remove', requiredTagNames: ['Family'] },
      t,
    );
    expect(rows.map((row) => row.label)).not.toContain('confirmAction.categoryTaxLineTags');
    expect(rows[2]).toEqual({ label: 'confirmAction.taxFormLine', value: 'T1 General' });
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
      t,
    );
    expect(rows.at(-1)).toEqual({
      label: 'confirmAction.categoryTaxLinePayees',
      value: 'confirmAction.categoryTaxLinePayeeRule.only',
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
      t,
    );
    expect(rows.slice(-2)).toEqual([
      { label: 'confirmAction.categoryTaxLineCurrentPayees', value: 'confirmAction.categoryTaxLinePayeeRule.except' },
      { label: 'confirmAction.categoryTaxLinePayees', value: 'confirmAction.categoryTaxLineAnyPayee' },
    ]);
  });

  it('adds no payee row for a card from a server without payee rules', () => {
    const rows = categoryTaxLineCardRows({ ...base, categoryTaxLineOp: 'add' }, t);
    expect(rows.map((row) => row.label)).not.toContain('confirmAction.categoryTaxLinePayees');
  });
});
