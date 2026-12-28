import { describe, it, expect } from 'vitest';
import { canReconcilePivot, isPivotLayoutComplete, swapPivotLayout } from './PivotLayoutEditor';
import { PivotField, PivotPercentOf } from '@/types/pivot';

const layout = {
  rows: { field: PivotField.CATEGORY },
  columns: { field: PivotField.MONTH },
  percentOf: PivotPercentOf.ROW,
};

describe('swapPivotLayout', () => {
  it('swaps the axes and keeps each figure the share of the same whole', () => {
    expect(swapPivotLayout(layout)).toEqual({
      rows: { field: PivotField.MONTH },
      columns: { field: PivotField.CATEGORY },
      percentOf: PivotPercentOf.COLUMN,
    });
    expect(swapPivotLayout({ ...layout, percentOf: PivotPercentOf.GRAND }).percentOf).toBe(PivotPercentOf.GRAND);
  });
});

describe('canReconcilePivot', () => {
  const key = { field: PivotField.TAG_KEY, tagKey: 'Bucket' };
  it('wants one Tag key axis, on either side, and a report that has the field', () => {
    expect(canReconcilePivot({ rows: layout.rows, columns: key }, PivotField.TAG_KEY)).toBe(true);
    expect(canReconcilePivot({ rows: key, columns: layout.columns }, PivotField.TAG_KEY)).toBe(true);
    expect(canReconcilePivot(layout, PivotField.TAG_KEY)).toBe(false);
    expect(canReconcilePivot({ rows: key, columns: { ...key, tagKey: 'Area' } }, PivotField.TAG_KEY)).toBe(false);
    expect(canReconcilePivot(layout)).toBe(false);
  });

  it('survives a swap of the axes', () => {
    expect(swapPivotLayout({ ...layout, columns: key, reconcileAccounts: true }).reconcileAccounts).toBe(true);
  });
});

describe('isPivotLayoutComplete', () => {
  it('wants two different axes and a key where one is needed', () => {
    expect(isPivotLayoutComplete(layout, PivotField.TAG_KEY)).toBe(true);
    expect(isPivotLayoutComplete({ ...layout, columns: { field: PivotField.CATEGORY } }, PivotField.TAG_KEY)).toBe(false);
    expect(isPivotLayoutComplete({ ...layout, columns: { field: PivotField.INCOME_EXPENSE } }, PivotField.TAG_KEY)).toBe(false);
    expect(isPivotLayoutComplete({ ...layout, columns: { field: PivotField.TAG_KEY } }, PivotField.TAG_KEY)).toBe(false);
    expect(
      isPivotLayoutComplete(
        { rows: { field: PivotField.TAG_KEY, tagKey: 'Project' }, columns: { field: PivotField.TAG_KEY, tagKey: 'Area' } },
        PivotField.TAG_KEY,
      ),
    ).toBe(true);
  });
});
