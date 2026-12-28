import { describe, it, expect } from 'vitest';
import {
  isSamePivotAxis,
  pivotDrillDownHref,
  pivotDrillDownHrefs,
  pivotExportRows,
  pivotFigureText,
  transposePivot,
  visiblePivotHeaders,
} from './pivot-table';
import { PivotField, PivotPercentOf, type PivotHeader, type PivotResult } from '@/types/pivot';

const A1 = '11111111-1111-4111-8111-111111111111';
const A2 = '11111111-1111-4111-8111-222222222222';
const C1 = '22222222-2222-4222-8222-111111111111';
const T1 = '44444444-4444-4444-8444-111111111111';
const T2 = '44444444-4444-4444-8444-222222222222';
const YEAR = { label: 'This year', startDate: '2026-01-01', endDate: '2026-12-31' };

const paramsOf = (href: string | null) => new URLSearchParams((href ?? '').split('?')[1] ?? '');

const header = (key: string, over: Partial<PivotHeader> = {}): PivotHeader => ({
  key,
  label: key,
  depth: 0,
  ...over,
});

const pivot: PivotResult = {
  rows: {
    field: 'CATEGORY',
    overlapping: false,
    headers: [
      header('tree:t', { label: 'Transport', subtotal: true }),
      header('fuel', { label: 'Fuel', depth: 1 }),
      header('tolls', { label: 'Tolls', depth: 1 }),
      header('lodging', { label: 'Accommodation' }),
    ],
  },
  columns: {
    field: 'TAG_KEY',
    tagKey: 'Project',
    overlapping: true,
    headers: [header('a', { label: 'Trip A' }), header('b', { label: 'Trip B' })],
  },
  cells: {
    'tree:t': { a: { value: 120, count: 2, percentage: 57 }, b: { value: 90, count: 2 } },
    fuel: { a: { value: 100, count: 1 } },
  },
  rowTotals: { 'tree:t': { value: 210, count: 4 } },
  columnTotals: { a: { value: 420, count: 3 } },
  grandTotal: { value: 910, count: 6 },
  percentOf: PivotPercentOf.ROW,
};

describe('isSamePivotAxis', () => {
  const axis = (field: PivotField, tagKey?: string) => ({ field, ...(tagKey ? { tagKey } : {}) });

  it('tells two fields apart, and two tag keys', () => {
    expect(isSamePivotAxis(axis(PivotField.MONTH), axis(PivotField.INCOME_EXPENSE))).toBe(false);
    expect(isSamePivotAxis(axis(PivotField.TAG_KEY, 'Project'), axis(PivotField.TAG_KEY, 'Area'))).toBe(false);
    expect(isSamePivotAxis(axis(PivotField.TAG_KEY, 'Project'), axis(PivotField.TAG_KEY, ' project'))).toBe(true);
  });

  it('reads Income and expenses as the category tree it is', () => {
    expect(isSamePivotAxis(axis(PivotField.INCOME_EXPENSE), axis(PivotField.CATEGORY))).toBe(true);
    expect(isSamePivotAxis(axis(PivotField.CATEGORY), axis(PivotField.INCOME_EXPENSE))).toBe(true);
  });
});

describe('transposePivot', () => {
  it('swaps the axes, the cells, the totals and what a share is of', () => {
    const swapped = transposePivot(pivot);
    expect(swapped.rows).toBe(pivot.columns);
    expect(swapped.columns).toBe(pivot.rows);
    expect(swapped.cells.a['tree:t']).toEqual({ value: 120, count: 2, percentage: 57 });
    expect(swapped.cells.a.fuel.value).toBe(100);
    expect(swapped.rowTotals).toBe(pivot.columnTotals);
    expect(swapped.columnTotals).toBe(pivot.rowTotals);
    expect(swapped.percentOf).toBe(PivotPercentOf.COLUMN);
    expect(transposePivot(swapped)).toEqual(pivot);
  });

  it('keeps the reconciliation, which has no orientation', () => {
    const reconciliation = { tagKey: 'Bucket', asOf: '2026-12-31', notComputedReason: 'noAccount' as const };
    expect(transposePivot({ ...pivot, reconciliation }).reconciliation).toBe(reconciliation);
  });

  it('keeps a share of the grand total as it is', () => {
    expect(transposePivot({ ...pivot, percentOf: PivotPercentOf.GRAND }).percentOf).toBe(PivotPercentOf.GRAND);
  });
});

describe('visiblePivotHeaders', () => {
  it('hides what a folded subtotal holds and keeps the subtotal', () => {
    expect(visiblePivotHeaders(pivot.rows.headers, new Set(['tree:t'])).map((h) => h.key)).toEqual([
      'tree:t',
      'lodging',
    ]);
    expect(visiblePivotHeaders(pivot.rows.headers, new Set())).toHaveLength(4);
  });
});

describe('pivotFigureText', () => {
  const labels = { knownPart: (a: string) => `Unknown (${a} known)`, partial: '(partial)', unknown: 'n/a' };
  const format = (v: number) => `€${v}`;
  it('reads a value, a withheld figure with its known part, and nothing known', () => {
    expect(pivotFigureText({ value: 5, count: 1 }, format, labels)).toBe('€5');
    expect(pivotFigureText({ value: null, knownValue: 3, incomplete: true, count: 2 }, format, labels)).toBe(
      'Unknown (€3 known) (partial)',
    );
    expect(pivotFigureText({ value: null, incomplete: true, count: 1 }, format, labels)).toBe('n/a (partial)');
    expect(pivotFigureText(undefined, format, labels)).toBe('');
  });
});

describe('pivotExportRows', () => {
  it('lists every row indented by depth, then the totals line', () => {
    const { headers, body, total } = pivotExportRows(
      pivot,
      { corner: 'Category / Project', totalRow: 'Net income', totalColumn: 'Total', rowLabel: (h) => h.label, columnLabel: (h) => h.label },
      (figure) => figure?.value ?? '',
    );
    expect(headers).toEqual(['Category / Project', 'Trip A', 'Trip B', 'Total']);
    expect(body[0]).toEqual(['Transport', 120, 90, 210]);
    expect(body[1]).toEqual(['  Fuel', 100, '', '']);
    expect(total).toEqual(['Net income', 420, '', 910]);
  });

  it('follows every figure column with its share when shares are exported', () => {
    const { headers, body } = pivotExportRows(
      pivot,
      {
        corner: 'Category / Project',
        totalRow: 'Total',
        totalColumn: 'Total',
        rowLabel: (h) => h.label,
        columnLabel: (h) => h.label,
        shareLabel: (name) => `${name} (share)`,
      },
      (figure) => figure?.value ?? '',
      (figure) => figure?.percentage ?? '',
    );
    expect(headers).toEqual([
      'Category / Project',
      'Trip A',
      'Trip A (share)',
      'Trip B',
      'Trip B (share)',
      'Total',
      'Total (share)',
    ]);
    expect(body[0]).toHaveLength(headers.length);
  });
});

describe('pivotDrillDownHref', () => {
  it('narrows the register by both headers of a cell over the report dates', () => {
    const href = pivotDrillDownHref(null, YEAR, [
      header(C1, { drill: { categoryId: C1 } }),
      header('q1', { drill: { startDate: '2026-01-01', endDate: '2026-03-31' } }),
    ]);
    const params = paramsOf(href);
    expect(params.get('categoryIds')).toBe(C1);
    expect(params.get('startDate')).toBe('2026-01-01');
    expect(params.get('endDate')).toBe('2026-03-31');
  });

  it('keeps a period inside the report window', () => {
    const params = paramsOf(
      pivotDrillDownHref(null, { ...YEAR, startDate: '2026-02-10' }, [
        header('q1', { drill: { startDate: '2026-01-01', endDate: '2026-03-31' } }),
      ]),
    );
    expect(params.get('startDate')).toBe('2026-02-10');
  });

  it('filters by the first tag header and searches for the second, so the register ANDs them', () => {
    const params = paramsOf(
      pivotDrillDownHref(null, YEAR, [
        header('a', { drill: { tagIds: [T1], tagNames: ['Project:Trip A'] } }),
        header('o', { drill: { tagIds: [T2], tagNames: ['Cost "Centre":Office'] } }),
      ]),
    );
    expect(params.get('tagIds')).toBe(T1);
    expect(params.get('search')).toBe('tag:="Cost \\"Centre\\":Office"');
  });

  const byTags = (...ids: string[]) => ({
    filterGroups: [{ conditions: [{ field: 'tag' as const, value: ids }] }],
  });

  it("keeps the report's own tag filter when a header names a tag outside it", () => {
    const VACATION = '44444444-4444-4444-8444-333333333333';
    const params = paramsOf(
      pivotDrillDownHref(byTags(VACATION), YEAR, [
        header(C1, { drill: { categoryId: C1 } }),
        header('value:trip a', { drill: { tagIds: [T1], tagNames: ['Project:Trip A'] } }),
      ]),
    );
    expect(params.get('tagIds')).toBe(VACATION);
    expect(params.get('search')).toBe('tag:="Project:Trip A"');
    // A header that is one of the report's own tags narrows the filter to it.
    expect(
      paramsOf(
        pivotDrillDownHref(byTags(VACATION, T1), YEAR, [
          header(T1, { drill: { tagIds: [T1], tagNames: ['Trip'] } }),
        ]),
      ).get('tagIds'),
    ).toBe(T1);
  });

  it('gives no link for a tag it would have to search for but cannot say exactly', () => {
    expect(
      pivotDrillDownHref(byTags(T2), YEAR, [header('s', { drill: { tagIds: [T1], tagNames: ['Star*'] } })]),
    ).toBeNull();
  });

  it("keeps an account type's accounts within the report's own", () => {
    const params = paramsOf(
      pivotDrillDownHref({ accountIds: [A1] }, YEAR, [header('CHEQUING', { drill: { accountIds: [A1, A2] } })]),
    );
    expect(params.get('accountIds')).toBe(A1);
    expect(params.get('accountStatus')).toBe('all');
  });

  it('narrows an account header within an account type crossed with it, in either orientation', () => {
    const account = header(A1, { drill: { accountIds: [A1] } });
    const chequing = header('CHEQUING', { drill: { accountIds: [A1, A2] } });
    expect(paramsOf(pivotDrillDownHref(null, YEAR, [account, chequing])).get('accountIds')).toBe(A1);
    expect(paramsOf(pivotDrillDownHref(null, YEAR, [chequing, account])).get('accountIds')).toBe(A1);
  });

  it('opens Untagged as the transactions with no tag', () => {
    const params = paramsOf(pivotDrillDownHref({ categoryIds: [C1] }, YEAR, [header('none', { special: 'untagged' })]));
    expect(params.get('categoryIds')).toBe(C1);
    expect(params.get('tagIds')).toBeNull();
    expect(params.get('search')).toBe('-has:tag');
  });

  it('gives no link for a header the register cannot narrow to', () => {
    const month = header('m', { drill: { startDate: '2026-01-01', endDate: '2026-01-31' } });
    expect(pivotDrillDownHref(null, YEAR, [header('none', { special: 'noPayee' }), month])).toBeNull();
    expect(pivotDrillDownHref(null, YEAR, [month, header('none', { special: 'noValue' })])).toBeNull();
    expect(pivotDrillDownHref(null, YEAR, [header('name:Corner shop'), month])).toBeNull();
    // The other axis's total still links.
    expect(pivotDrillDownHref(null, YEAR, [undefined, month])).not.toBeNull();
  });

  it('opens a category group header by its name, and refuses one it cannot say', () => {
    expect(
      paramsOf(
        pivotDrillDownHref(null, YEAR, [header('g1', { label: 'Household', drill: { categoryGroupId: 'g1' } })]),
      ).get('search'),
    ).toBe('group:="Household"');
    expect(
      pivotDrillDownHref(null, YEAR, [header('g1', { label: 'All*', drill: { categoryGroupId: 'g1' } })]),
    ).toBeNull();
  });

  describe('a section of an Income and expenses axis', () => {
    const C2 = '22222222-2222-4222-8222-222222222222';
    const expenses = header('expense', {
      drill: { categoryTypes: ['expense', 'uncategorized'], heldCategoryIds: [C1, 'uncategorized'], transfers: false },
    });
    const transfers = header('transfer', {
      drill: { categoryTypes: ['transfer'], heldCategoryIds: [C1], transfers: true },
    });
    const january = header('2026-01', { drill: { startDate: '2026-01-01', endDate: '2026-01-31' } });

    it('opens every category of its types', () => {
      const params = paramsOf(pivotDrillDownHref(null, YEAR, [expenses, january]));
      expect(params.get('categoryIds')).toBe('expense,uncategorized');
      expect(params.get('search')).toBe('-is:transfer');
      expect(params.get('endDate')).toBe('2026-01-31');
    });

    it('stays inside a report that filters by category itself', () => {
      const params = paramsOf(pivotDrillDownHref({ categoryIds: [C1, C2] }, YEAR, [expenses]));
      expect(params.get('categoryIds')).toBe(`${C1},uncategorized`);
      // Two category groups: the register has one list, so it takes neither.
      const twice = { filterGroups: [[C1, C2], [C1]].map((value) => ({ conditions: [{ field: 'category' as const, value }] })) };
      expect(paramsOf(pivotDrillDownHref(twice, YEAR, [expenses])).get('categoryIds')).toBe(`${C1},uncategorized`);
    });

    it('lists transfers only, inside a report that filters by category too', () => {
      const all = paramsOf(pivotDrillDownHref(null, YEAR, [transfers]));
      expect([all.get('categoryIds'), all.get('search')]).toEqual(['transfer', null]);
      const filtered = paramsOf(pivotDrillDownHref({ categoryIds: [C1, C2] }, YEAR, [transfers]));
      expect([filtered.get('categoryIds'), filtered.get('search')]).toEqual([C1, 'is:transfer']);
    });

    it('tells the purchases of a category from the transfers that hold it', () => {
      const search = (isTransfer: boolean, id = C1) =>
        paramsOf(pivotDrillDownHref(null, YEAR, [header('c', { drill: { categoryId: id, transfers: isTransfer } })])).get('search');
      expect(search(false)).toBe('-is:transfer');
      expect(search(true)).toBe('is:transfer');
      expect(search(false, 'uncategorized')).toBeNull();
    });

    it("puts the report's own text last, so a quote it leaves open takes no term", () => {
      const report = { searchText: '"coffee' };
      expect(paramsOf(pivotDrillDownHref(report, YEAR, [expenses])).get('search')).toBe('-is:transfer "coffee');
    });

    it('pins the categories where a type would list another section too', () => {
      const mixed = header('expense', { drill: { heldCategoryIds: [C1, C2], transfers: false } });
      expect(paramsOf(pivotDrillDownHref(null, YEAR, [mixed])).get('categoryIds')).toBe(`${C1},${C2}`);
    });

    it('does not link where the categories cannot be listed', () => {
      const unnamed = header('transfer', { drill: { categoryTypes: ['transfer'], transfers: true } });
      expect(pivotDrillDownHref({ categoryIds: [C1] }, YEAR, [unnamed])).toBeNull();
      const many = header('expense', { drill: { heldCategoryIds: Array.from({ length: 400 }, (_, i) => `c${i}`), transfers: false } });
      expect(pivotDrillDownHref(null, YEAR, [many])).toBeNull();
    });

    it("opens the report's own filters for the Overall total", () => {
      const overall = header('total', { special: 'overallTotal', drill: {} });
      const params = paramsOf(pivotDrillDownHref({ categoryIds: [C1] }, YEAR, [overall, january]));
      expect(params.get('categoryIds')).toBe(C1);
      expect(params.get('startDate')).toBe('2026-01-01');
    });
  });

  it('works each pair of headers out once, by its order', () => {
    const hrefs = pivotDrillDownHrefs(null, YEAR);
    const fuel = header(C1, { drill: { categoryId: C1 } });
    const q1 = header('q1', { drill: { startDate: '2026-01-01', endDate: '2026-03-31' } });
    const first = hrefs(fuel, q1);
    expect(first).toBe(pivotDrillDownHref(null, YEAR, [fuel, q1]));
    expect(hrefs(fuel, q1)).toBe(first);
    expect(hrefs(header('none', { special: 'noPayee' }), q1)).toBeNull();
    expect(hrefs(header('none', { special: 'noPayee' }), q1)).toBeNull();
  });

  it('stays on transfers under a transfer measure', () => {
    expect(paramsOf(pivotDrillDownHref(null, YEAR, [], { transferMeasure: true })).get('categoryIds')).toBe('transfer');
  });

  it('replaces the report payee filter with a payee header', () => {
    const P1 = '33333333-3333-4333-8333-111111111111';
    const params = paramsOf(pivotDrillDownHref(null, YEAR, [header(P1, { drill: { payeeId: P1 } })]));
    expect(params.get('payeeIds')).toBe(P1);
  });
});
