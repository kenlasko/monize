import { describe, it, expect } from 'vitest';
import type { AllocationBreakdown, AllocationBreakdownSlice } from '@/types/investment';
import { allocationRows } from './allocation-rows';

const slice = (id: string, value: number, extra: Partial<AllocationBreakdownSlice> = {}): AllocationBreakdownSlice => ({
  id,
  name: id,
  symbol: null,
  key: null,
  value,
  percentage: value / 10,
  items: [],
  ...extra,
});
const breakdown = (extra: Partial<AllocationBreakdown>): AllocationBreakdown => ({
  by: 'country',
  currencyCode: 'CAD',
  totalPortfolioValue: 1000,
  knownSubtotal: 1000,
  slices: [],
  unclassified: null,
  undrawnCashDebt: null,
  undrawnSymbols: [],
  ...extra,
});
const labels = { slice: (s: AllocationBreakdownSlice) => `<${s.name}>`, other: (n: number) => `Other ${n}` };
const many = (n: number) => Array.from({ length: n }, (_, i) => slice(`s${i}`, 100 - i));

describe('allocationRows', () => {
  it('keeps the ten largest and puts the rest and the unclassified value in Other', () => {
    const rows = allocationRows(
      breakdown({ slices: many(12), unclassified: slice('other', 20) }),
      labels,
    );

    expect(rows).toHaveLength(11);
    expect(rows[10]).toMatchObject({ id: 'other', value: 90 + 89 + 20, slice: null });
    expect(rows[10].smaller.map((r) => r.id)).toEqual(['s10', 's11']);
    expect(rows[10].unclassified?.value).toBe(20);
  });

  it('folds securities as the chart does: a tail of one is drawn as itself', () => {
    expect(allocationRows(breakdown({ by: 'security', slices: many(11) }), labels)).toHaveLength(11);

    const folded = allocationRows(breakdown({ by: 'security', slices: many(12) }), labels);
    expect(folded).toHaveLength(11);
    expect(folded[10]).toMatchObject({ id: 'other', label: 'Other 2' });
  });

  it('labels a security by its symbol and any other slice by its name', () => {
    const [security, cash] = allocationRows(
      breakdown({
        by: 'security',
        slices: [slice('1', 60, { symbol: 'XEQ', name: 'All Equity' }), slice('cash', 40, { name: 'Cash', key: 'cash' })],
      }),
      labels,
    );

    expect(security).toMatchObject({ label: 'XEQ', detail: 'All Equity' });
    expect(cash).toMatchObject({ label: '<Cash>', detail: null });
  });

  it('still lists an Other that is worth nothing or less', () => {
    const rows = allocationRows(breakdown({ unclassified: slice('other', -5) }), labels);

    expect(rows).toEqual([expect.objectContaining({ id: 'other', value: -5 })]);
  });

  it('has no Other when everything is drawn and classified', () => {
    expect(allocationRows(breakdown({ slices: many(3) }), labels).map((r) => r.id)).toEqual(['s0', 's1', 's2']);
  });
});
