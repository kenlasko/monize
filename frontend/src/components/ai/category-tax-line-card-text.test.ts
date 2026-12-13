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
