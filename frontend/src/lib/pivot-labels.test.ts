import { describe, it, expect } from 'vitest';
import { pivotAxisLabel, pivotHeaderLabel } from './pivot-labels';

const t = (key: string, values?: Record<string, string | number>) =>
  values ? `${key}(${Object.values(values).join(',')})` : key;

describe('pivotHeaderLabel', () => {
  it('names the no-value header by the axis key', () => {
    expect(
      pivotHeaderLabel(t, t, { field: 'TAG_KEY', tagKey: 'Project' }, { key: 'none', label: 'No value', depth: 0, special: 'noValue' }),
    ).toBe('pivot.special.noValue(Project)');
  });

  it('translates the other special headers, account types and a parent own postings', () => {
    expect(pivotHeaderLabel(t, t, { field: 'TAG' }, { key: 'none', label: 'Untagged', depth: 0, special: 'untagged' })).toBe(
      'pivot.special.untagged',
    );
    expect(pivotHeaderLabel(t, t, { field: 'ACCOUNT_TYPE' }, { key: 'CREDIT_CARD', label: 'CREDIT_CARD', depth: 0 })).toBe(
      'accountTypes.CREDIT_CARD',
    );
    expect(pivotHeaderLabel(t, t, { field: 'CATEGORY' }, { key: 'c1', label: 'Transport', depth: 1, own: true })).toBe(
      'pivot.ownPostings(Transport)',
    );
    expect(pivotHeaderLabel(t, t, { field: 'PAYEE' }, { key: 'p1', label: 'Shell', depth: 0 })).toBe('Shell');
  });
});

describe('pivotAxisLabel', () => {
  it('names a tag-key axis by its key and every other by its field', () => {
    expect(pivotAxisLabel(t, { field: 'TAG_KEY', tagKey: 'Project' })).toBe('Project');
    expect(pivotAxisLabel(t, { field: 'MONTH' })).toBe('pivot.pivotField.MONTH');
    expect(pivotAxisLabel(t, { field: 'CURRENCY' }, 'investmentPivotField')).toBe('pivot.investmentPivotField.CURRENCY');
  });
});
