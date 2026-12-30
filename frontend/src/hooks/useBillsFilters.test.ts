import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@/test/render';
import { EMPTY_BILLS_FILTERS, type BillsFilterState } from '@/lib/bills-filters';
import { useAuthStore } from '@/store/authStore';
import { useBillsFilters } from './useBillsFilters';

const FILTERS: BillsFilterState = {
  type: 'deposits',
  search: 'rent',
  payeeIds: ['p1'],
  accountIds: ['a1', 'a2'],
  accountStatus: 'active',
  institutionIds: ['i1'],
  accountTypes: ['CREDIT_CARD'],
  taxAdvantaged: 'no',
  categoryIds: ['c1'],
};

describe('useBillsFilters', () => {
  beforeEach(() => {
    // Filters persist to localStorage, so reset it to keep cases isolated.
    localStorage.clear();
    useAuthStore.setState({ user: null, actingAsUserId: null });
  });

  it('is no filter for the next person here, and still on when its owner is back', () => {
    const as = (id: string, actingAsUserId: string | null = null) =>
      act(() => useAuthStore.setState({ user: { id } as never, actingAsUserId }));
    as('ann');
    const { result } = renderHook(() => useBillsFilters());
    act(() => result.current[1](FILTERS));
    as('ben');
    expect(result.current[0]).toEqual(EMPTY_BILLS_FILTERS);
    as('ann', 'ben');
    expect(result.current[0]).toEqual(EMPTY_BILLS_FILTERS);
    as('ben', 'ann');
    expect(result.current[0]).toEqual(EMPTY_BILLS_FILTERS);
    as('ann');
    expect(result.current[0]).toEqual(FILTERS);
  });

  it('starts with no filters', () => {
    const { result } = renderHook(() => useBillsFilters());
    expect(result.current[0]).toEqual(EMPTY_BILLS_FILTERS);
  });

  it('remembers every filter for the next visit', () => {
    const first = renderHook(() => useBillsFilters());
    act(() => first.result.current[1](FILTERS));
    expect(first.result.current[0]).toEqual(FILTERS);
    first.unmount();

    const second = renderHook(() => useBillsFilters());
    expect(second.result.current[0]).toEqual(FILTERS);
  });

  it('reads the filters this browser kept before the panel', () => {
    localStorage.setItem('monize-bills-filter-type', '"bills"');
    localStorage.setItem('monize-bills-payee-ids', '["p1"]');
    const { result } = renderHook(() => useBillsFilters());
    expect(result.current[0]).toEqual({ ...EMPTY_BILLS_FILTERS, type: 'bills', payeeIds: ['p1'] });
  });
});
