import { describe, it, expect } from 'vitest';
import {
  MAX_TRANSACTION_SEARCH_LENGTH,
  categoryGroupSearchTerm,
  categoryGroupsSearchTerm,
  customReportDrillDownHref,
  reportRegisterFilters,
  savedGroupFilterBlocksDrill,
} from './custom-report-links';
import { GroupByType, type ReportFilters } from '@/types/custom-report';
import { MAX_FILTER_IDS } from '@/lib/payee-selection';

const A1 = '11111111-1111-4111-8111-111111111111';
const A2 = '11111111-1111-4111-8111-222222222222';
const C1 = '22222222-2222-4222-8222-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const P1 = '33333333-3333-4333-8333-111111111111';
const T1 = '44444444-4444-4444-8444-111111111111';
const TX = '55555555-5555-4555-8555-111111111111';

const YEAR = { label: 'This year', startDate: '2025-01-01', endDate: '2025-12-31' };

const paramsOf = (href: string | null) => new URLSearchParams((href ?? '').split('?')[1] ?? '');

describe('reportRegisterFilters', () => {
  it('reads the legacy fields when there are no filter groups, but never the legacy tags', () => {
    expect(
      reportRegisterFilters({
        accountIds: [A1],
        categoryIds: [C1],
        payeeIds: [P1],
        tagIds: [T1],
        searchText: 'gift',
      }),
    ).toEqual({ accountIds: [A1], categoryIds: [C1], payeeIds: [P1], excludePayeeIds: [], tagIds: [], search: 'gift' });
  });

  it('lets filter groups win over the legacy fields', () => {
    expect(
      reportRegisterFilters({
        accountIds: [A1],
        filterGroups: [{ conditions: [{ field: 'category', value: [C1] }] }],
      }),
    ).toEqual({ accountIds: [], categoryIds: [C1], payeeIds: [], excludePayeeIds: [], tagIds: [], search: '' });
  });

  it('unions the OR conditions of a single-field group', () => {
    const filters: ReportFilters = {
      filterGroups: [
        {
          conditions: [
            { field: 'account', value: [A1] },
            { field: 'account', value: [A2, A1] },
          ],
        },
        { conditions: [{ field: 'tag', value: T1 }] },
        { conditions: [{ field: 'text', value: 'christmas' }] },
      ],
    };
    expect(reportRegisterFilters(filters)).toEqual({
      accountIds: [A1, A2],
      categoryIds: [],
      payeeIds: [],
      excludePayeeIds: [],
      tagIds: [T1],
      search: 'christmas',
    });
  });

  it('drops what the register cannot express rather than narrowing past the report', () => {
    const filters: ReportFilters = {
      filterGroups: [
        // account OR category: no single register field holds it, and the
        // category it names is not carried either.
        {
          conditions: [
            { field: 'account', value: [A1] },
            { field: 'category', value: [C1] },
          ],
        },
        // A second group on category ANDs with the first: still not carried.
        { conditions: [{ field: 'category', value: [C2] }] },
        // Two payee groups AND together.
        { conditions: [{ field: 'payee', value: [P1] }] },
        { conditions: [{ field: 'payee', value: [P1] }] },
        // Text OR text.
        {
          conditions: [
            { field: 'text', value: 'a' },
            { field: 'text', value: 'b' },
          ],
        },
      ],
    };
    expect(reportRegisterFilters(filters)).toEqual({
      accountIds: [],
      categoryIds: [],
      payeeIds: [],
      excludePayeeIds: [],
      tagIds: [],
      search: '',
    });
  });

  it('leaves a tag pattern off, and keeps a tag list in another group', () => {
    const pattern = {
      field: 'tagPattern' as const,
      value: '',
      tagRules: [{ part: 'key' as const, op: 'equals' as const, term: 'projects' }],
    };
    const filters: ReportFilters = {
      filterGroups: [
        // The register has no name pattern: the group is not carried.
        { conditions: [pattern] },
        { conditions: [{ field: 'tag', value: [T1] }] },
        // A pattern ORed with an account: not carried either.
        { conditions: [pattern, { field: 'account', value: [A1] }] },
      ],
    };
    expect(reportRegisterFilters(filters)).toEqual({
      accountIds: [],
      categoryIds: [],
      payeeIds: [],
      excludePayeeIds: [],
      tagIds: [T1],
      search: '',
    });
  });

  it('carries an "all except" payee condition alone in its group as the payees hidden', () => {
    expect(
      reportRegisterFilters({
        filterGroups: [{ conditions: [{ field: 'payee', value: [P1], exclude: true }] }],
      }),
    ).toEqual({ accountIds: [], categoryIds: [], payeeIds: [], excludePayeeIds: [P1], tagIds: [], search: '' });
  });

  it('leaves off an "all except" list longer than the Transactions URL holds', () => {
    const many = Array.from({ length: MAX_FILTER_IDS + 1 }, (_, i) =>
      `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`,
    );
    expect(
      reportRegisterFilters({
        filterGroups: [{ conditions: [{ field: 'payee', value: many, exclude: true }] }],
      }).excludePayeeIds,
    ).toEqual([]);
  });

  it('leaves off an included payee list longer than the Transactions URL holds', () => {
    const many = Array.from({ length: MAX_FILTER_IDS + 1 }, (_, i) =>
      `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`,
    );
    expect(
      reportRegisterFilters({ filterGroups: [{ conditions: [{ field: 'payee', value: many }] }] }).payeeIds,
    ).toEqual([]);
    expect(reportRegisterFilters({ payeeIds: many }).payeeIds).toEqual([]);
  });

  it('ignores an "All payees" group, so a payee list in another group still carries over', () => {
    expect(
      reportRegisterFilters({
        filterGroups: [
          { conditions: [{ field: 'payee', value: [], exclude: true }] },
          { conditions: [{ field: 'payee', value: [P1] }] },
        ],
      }).payeeIds,
    ).toEqual([P1]);
  });

  it('drops an "all except" payee condition ORed with another payee condition', () => {
    const P2 = '33333333-3333-4333-8333-222222222222';
    expect(
      reportRegisterFilters({
        filterGroups: [
          {
            conditions: [
              { field: 'payee', value: [P1], exclude: true },
              { field: 'payee', value: [P2] },
            ],
          },
        ],
      }),
    ).toEqual({ accountIds: [], categoryIds: [], payeeIds: [], excludePayeeIds: [], tagIds: [], search: '' });
  });

  it('reads nothing from a missing filter object or empty groups', () => {
    const none = { accountIds: [], categoryIds: [], payeeIds: [], excludePayeeIds: [], tagIds: [], search: '' };
    expect(reportRegisterFilters(undefined)).toEqual(none);
    expect(reportRegisterFilters({ filterGroups: [{ conditions: [] }] })).toEqual(none);
  });
});

describe('customReportDrillDownHref', () => {
  const christmas: ReportFilters = {
    filterGroups: [
      { conditions: [{ field: 'account', value: [A1] }] },
      { conditions: [{ field: 'category', value: [C1] }] },
    ],
  };

  it('opens a listed transaction under the report filters and dates, flashing the row', () => {
    const params = paramsOf(
      customReportDrillDownHref(christmas, { groupBy: GroupByType.NONE, timeframe: YEAR }, TX),
    );
    expect(Object.fromEntries(params)).toEqual({
      accountIds: A1,
      accountStatus: 'all',
      categoryIds: C1,
      startDate: '2025-01-01',
      endDate: '2025-12-31',
      targetTransactionId: TX,
    });
  });

  it('does not target the aggregate cell of an ungrouped total', () => {
    const params = paramsOf(
      customReportDrillDownHref(christmas, { groupBy: GroupByType.NONE, timeframe: YEAR }, 'total'),
    );
    expect(params.has('targetTransactionId')).toBe(false);
    expect(params.get('categoryIds')).toBe(C1);
  });

  describe('category groups', () => {
    const G1 = '66666666-6666-4666-8666-111111111111';
    const G2 = '66666666-6666-4666-8666-222222222222';
    const groupNames = new Map([
      [G1, 'Automobile'],
      [G2, 'Home "Core" \\ Misc'],
    ]);
    const byGroup = { groupBy: GroupByType.CATEGORY_GROUP, timeframe: YEAR };
    const byPayee = { groupBy: GroupByType.PAYEE, timeframe: YEAR };

    it('narrows the register to a clicked group, by its exact quoted name', () => {
      const params = paramsOf(customReportDrillDownHref({}, byGroup, G1, { groupNames }));
      expect(params.get('search')).toBe('group:="Automobile"');
      expect(paramsOf(customReportDrillDownHref({}, byGroup, G2, { groupNames })).get('search')).toBe(
        'group:="Home \\"Core\\" \\\\ Misc"',
      );
    });

    it('opens No group as the negated wildcard, and keeps the report search', () => {
      const params = paramsOf(
        customReportDrillDownHref({ searchText: 'fuel' }, byGroup, 'none', { groupNames }),
      );
      expect(params.get('search')).toBe('fuel -group:*');
    });

    it('has no drill for a group row whose name is unknown', () => {
      expect(customReportDrillDownHref({}, byGroup, G1)).toBeNull();
    });

    it('carries a single saved group filter on a drill of another grouping', () => {
      const params = paramsOf(
        customReportDrillDownHref({ categoryGroupIds: [G1] }, byPayee, P1, { groupNames }),
      );
      expect(params.get('search')).toBe('group:="Automobile"');
      expect(params.get('payeeIds')).toBe(P1);
      expect(
        paramsOf(customReportDrillDownHref({ categoryGroupIds: ['none'] }, byPayee, P1)).get('search'),
      ).toBe('-group:*');
    });

    // The server reads any `*` as a glob, quoted or not, so a name holding
    // one cannot be matched exactly: no drill rather than a wider list.
    it('has no drill for a group whose name holds a *', () => {
      const starred = new Map([[G1, 'Auto*Home']]);
      expect(customReportDrillDownHref({}, byGroup, G1, { groupNames: starred })).toBeNull();
      expect(
        customReportDrillDownHref({ categoryGroupIds: [G1] }, byPayee, P1, { groupNames: starred }),
      ).toBeNull();
    });

    // The server cuts the search at its maximum length, so a term that does
    // not fit would be matched cut short.
    it('has no drill when the term, with the report search, runs past the search limit', () => {
      const long = new Map([[G1, 'G'.repeat(MAX_TRANSACTION_SEARCH_LENGTH)]]);
      expect(customReportDrillDownHref({}, byGroup, G1, { groupNames: long })).toBeNull();
      // 'group:=""' is 9 characters: a name of the rest fits exactly alone...
      const fits = 'G'.repeat(MAX_TRANSACTION_SEARCH_LENGTH - 9);
      expect(categoryGroupSearchTerm(G1, fits)).toBe(`group:="${fits}"`);
      // ...and not after the report's own search text and its space.
      expect(categoryGroupSearchTerm(G1, fits, 'fuel')).toBeNull();
      expect(
        customReportDrillDownHref({ searchText: 'fuel' }, byGroup, G1, {
          groupNames: new Map([[G1, fits]]),
        }),
      ).toBeNull();
      expect(categoryGroupSearchTerm('none', undefined, 'x'.repeat(MAX_TRANSACTION_SEARCH_LENGTH))).toBeNull();
    });

    it('carries several saved groups as one value list, and a row still pins its own group', () => {
      const filters = { categoryGroupIds: [G1, G2], searchText: 'fuel' };
      const params = paramsOf(customReportDrillDownHref(filters, byPayee, P1, { groupNames }));
      expect(params.get('search')).toBe('fuel group:="Automobile"|"Home \\"Core\\" \\\\ Misc"');
      expect(params.get('payeeIds')).toBe(P1);
      expect(
        paramsOf(customReportDrillDownHref(filters, byGroup, G1, { groupNames })).get('search'),
      ).toBe('fuel group:="Automobile"');
    });

    it('has no drill for several saved groups the search cannot say', () => {
      const drill = (ids: string[], names = groupNames) =>
        customReportDrillDownHref({ categoryGroupIds: ids }, byPayee, P1, { groupNames: names });
      // No group is a term of its own; the search has no OR across terms.
      expect(drill([G1, 'none'])).toBeNull();
      // One unknown or starred name spoils the list.
      expect(drill([G1, G2], new Map([[G1, 'Automobile']]))).toBeNull();
      expect(drill([G1, G2], new Map([[G1, 'Automobile'], [G2, 'Ho*me']]))).toBeNull();
    });

    describe('categoryGroupsSearchTerm', () => {
      const nameOf = (id: string) => groupNames.get(id);

      it('is one exact term for one group, a list for several, a repeated id once', () => {
        expect(categoryGroupsSearchTerm([G1], nameOf)).toBe('group:="Automobile"');
        expect(categoryGroupsSearchTerm([G1, G1], nameOf)).toBe('group:="Automobile"');
        expect(categoryGroupsSearchTerm([G2, G1], nameOf)).toBe(
          'group:="Home \\"Core\\" \\\\ Misc"|"Automobile"',
        );
        expect(categoryGroupsSearchTerm(['none', 'none'], nameOf)).toBe('-group:*');
      });

      it('is null for no groups, and for a list past the search limit', () => {
        expect(categoryGroupsSearchTerm([], nameOf)).toBeNull();
        const half = 'H'.repeat(MAX_TRANSACTION_SEARCH_LENGTH / 2);
        expect(categoryGroupsSearchTerm([G1, G2], () => half)).toBeNull();
        // 'group:=""|""' is 12 characters.
        const fits = 'F'.repeat((MAX_TRANSACTION_SEARCH_LENGTH - 12) / 2);
        expect(categoryGroupsSearchTerm([G1, G2], () => fits)).toHaveLength(MAX_TRANSACTION_SEARCH_LENGTH);
      });
    });

    describe('savedGroupFilterBlocksDrill', () => {
      it('blocks only a saved filter the search cannot say, and never a Category group grouping', () => {
        const blocks = (ids: string[] | undefined, groupBy: string = GroupByType.PAYEE) =>
          savedGroupFilterBlocksDrill(ids ? { categoryGroupIds: ids } : {}, groupBy, groupNames);
        expect(blocks(undefined)).toBe(false);
        expect(blocks([G1, G2])).toBe(false);
        expect(blocks(['none'])).toBe(false);
        expect(blocks([G1, 'none'])).toBe(true);
        expect(blocks([G1, 'none'], GroupByType.CATEGORY_GROUP)).toBe(false);
        expect(
          savedGroupFilterBlocksDrill(
            { categoryGroupIds: [G1], searchText: 'x'.repeat(MAX_TRANSACTION_SEARCH_LENGTH) },
            GroupByType.PAYEE,
            groupNames,
          ),
        ).toBe(true);
      });
    });
  });

  describe('under a transfer measure (transfer categories, section 8)', () => {
    const measure = { transferMeasure: true };

    it('opens a Transfer category group on its own category', () => {
      const params = paramsOf(
        customReportDrillDownHref({}, { groupBy: GroupByType.CATEGORY, timeframe: YEAR }, C2, measure),
      );
      expect(params.get('categoryIds')).toBe(C2);
    });

    it('opens the No category group on transfers, which Uncategorized leaves out', () => {
      const params = paramsOf(
        customReportDrillDownHref(
          {},
          { groupBy: GroupByType.CATEGORY, timeframe: YEAR },
          'uncategorized',
          measure,
        ),
      );
      expect(params.get('categoryIds')).toBe('transfer');
    });

    it('keeps a drill by month on transfers when the report names no category', () => {
      const params = paramsOf(
        customReportDrillDownHref({}, { groupBy: GroupByType.MONTH, timeframe: YEAR }, '2025-03', measure),
      );
      expect(params.get('categoryIds')).toBe('transfer');
      expect(params.get('startDate')).toBe('2025-03-01');
    });

    it('leaves a report without a measure as it was', () => {
      const params = paramsOf(
        customReportDrillDownHref(
          {},
          { groupBy: GroupByType.CATEGORY, timeframe: YEAR },
          'uncategorized',
        ),
      );
      expect(params.get('categoryIds')).toBe('uncategorized');
    });
  });

  it('narrows to the clicked category, keeping the other report filters', () => {
    const params = paramsOf(
      customReportDrillDownHref(christmas, { groupBy: GroupByType.CATEGORY, timeframe: YEAR }, C2),
    );
    expect(params.get('categoryIds')).toBe(C2);
    expect(params.get('accountIds')).toBe(A1);
  });

  it('passes the uncategorized pseudo-id through', () => {
    const params = paramsOf(
      customReportDrillDownHref({}, { groupBy: GroupByType.CATEGORY, timeframe: YEAR }, 'uncategorized'),
    );
    expect(params.get('categoryIds')).toBe('uncategorized');
  });

  it('narrows to a clicked payee or tag, and keeps the report filters for a group the register cannot name', () => {
    const payee = paramsOf(customReportDrillDownHref({}, { groupBy: GroupByType.PAYEE, timeframe: YEAR }, P1));
    expect(payee.get('payeeIds')).toBe(P1);
    const tag = paramsOf(customReportDrillDownHref({}, { groupBy: GroupByType.TAG, timeframe: YEAR }, T1));
    expect(tag.get('tagIds')).toBe(T1);
    const unknown = paramsOf(
      customReportDrillDownHref(christmas, { groupBy: GroupByType.PAYEE, timeframe: YEAR }, 'unknown'),
    );
    expect(unknown.has('payeeIds')).toBe(false);
    expect(unknown.get('categoryIds')).toBe(C1);
    const untagged = paramsOf(
      customReportDrillDownHref({}, { groupBy: GroupByType.TAG, timeframe: YEAR }, 'untagged'),
    );
    expect(untagged.has('tagIds')).toBe(false);
  });

  it.each([
    [GroupByType.YEAR, '2025', '2025-01-01', '2025-12-31'],
    [GroupByType.MONTH, '2025-02', '2025-02-01', '2025-02-28'],
    [GroupByType.MONTH, '2024-02', '2024-02-01', '2024-02-29'],
    [GroupByType.WEEK, '2025-03-02', '2025-03-02', '2025-03-08'],
    [GroupByType.DAY, '2025-03-04', '2025-03-04', '2025-03-04'],
  ])('narrows the dates to a clicked %s period', (groupBy, id, start, end) => {
    const params = paramsOf(
      customReportDrillDownHref({}, { groupBy, timeframe: { label: 'x', startDate: '2024-01-01', endDate: '2025-12-31' } }, id),
    );
    expect(params.get('startDate')).toBe(start);
    expect(params.get('endDate')).toBe(end);
  });

  it('keeps a period inside the report dates', () => {
    const params = paramsOf(
      customReportDrillDownHref(
        {},
        { groupBy: GroupByType.MONTH, timeframe: { label: 'x', startDate: '2025-03-15', endDate: '2025-04-10' } },
        '2025-03',
      ),
    );
    expect(params.get('startDate')).toBe('2025-03-15');
    expect(params.get('endDate')).toBe('2025-03-31');
    const week = paramsOf(
      customReportDrillDownHref(
        {},
        { groupBy: GroupByType.WEEK, timeframe: { label: 'x', startDate: '2025-03-01', endDate: '2025-03-04' } },
        '2025-02-23',
      ),
    );
    expect(week.get('startDate')).toBe('2025-03-01');
    expect(week.get('endDate')).toBe('2025-03-01');
  });
});
