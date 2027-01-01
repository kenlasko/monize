import { describe, it, expect } from 'vitest';
import { foldAllocationSlices, type AllocationChartSlice } from './allocation-callout-slices';

function slice(i: number, value: number, percentage: number): AllocationChartSlice {
  return { name: `S${i}`, fullName: `Security ${i}`, value, percentage, color: `c${i}` };
}

const other = { label: (count: number) => `Other (${count})`, color: 'grey' };

describe('foldAllocationSlices', () => {
  it('returns every slice when there are no more than named + 1', () => {
    const slices = Array.from({ length: 11 }, (_, i) => slice(i, 10, 100 / 11));
    expect(foldAllocationSlices(slices, other)).toEqual(slices);
  });

  it('folds the tail past the named slices into one Other slice', () => {
    const slices = [
      slice(0, 500, 50),
      slice(1, 300, 30),
      slice(2, 100.1, 10.01),
      slice(3, 99.9, 9.99),
    ];
    const folded = foldAllocationSlices(slices, other, 2);
    expect(folded).toHaveLength(3);
    expect(folded.slice(0, 2)).toEqual(slices.slice(0, 2));
    expect(folded[2]).toEqual({
      sliceId: 'other',
      name: 'Other (2)',
      fullName: 'Other (2)',
      value: 200,
      percentage: 20,
      color: 'grey',
    });
  });

  it('keeps the largest slices whatever their order, in the order given', () => {
    const slices = [slice(0, 5, 5), slice(1, 10, 10), slice(2, 1, 1), slice(3, 84, 84)];
    const folded = foldAllocationSlices(slices, other, 2);
    expect(folded.map((s) => s.name)).toEqual(['S1', 'S3', 'Other (2)']);
    expect(folded[2].value).toBe(6);
  });

  it('keeps the whole allocation in the donut after folding', () => {
    const slices = Array.from({ length: 25 }, (_, i) => slice(i, 4, 4));
    const folded = foldAllocationSlices(slices, other);
    expect(folded).toHaveLength(11);
    expect(folded[10].name).toBe('Other (15)');
    expect(folded.reduce((t, s) => t + s.value, 0)).toBe(100);
    expect(folded.reduce((t, s) => t + s.percentage, 0)).toBe(100);
  });
});
