import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, renderHook } from '@/test/render';
import { EMPTY_BILLS_FILTERS, type BillsFilterState } from '@/lib/bills-filters';
import { clearIdentityScopedLocalStorage } from '@/lib/identity-session-storage';
import { adoptUserLocalStorage } from '@/lib/user-local-storage';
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
  });

  it('is not carried into the bills of a person the reader acts for', () => {
    const own = renderHook(() => useBillsFilters());
    act(() => own.result.current[1](FILTERS));
    own.unmount();

    clearIdentityScopedLocalStorage();
    expect(renderHook(() => useBillsFilters()).result.current[0]).toEqual(EMPTY_BILLS_FILTERS);
  });

  it('lets go of the filters another tab dropped, instead of writing them back', () => {
    const { result } = renderHook(() => useBillsFilters());
    act(() => result.current[1](FILTERS));
    clearIdentityScopedLocalStorage();
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'monize-bills-payee-ids', newValue: null }),
      );
    });
    expect(result.current[0]).toEqual(EMPTY_BILLS_FILTERS);

    act(() => result.current[1]({ ...result.current[0], type: 'bills' }));
    expect(localStorage.getItem('monize-bills-payee-ids')).toBe('[]');
    expect(localStorage.getItem('monize-bills-name-search')).toBe('""');
  });

  it('takes over what a sign-in in another tab brings back after the removal', () => {
    const says = (key: string, newValue: string | null) =>
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
      });
    const { result } = renderHook(() => useBillsFilters());
    act(() => result.current[1](FILTERS));
    clearIdentityScopedLocalStorage();
    says('monize-bills-payee-ids', null);
    localStorage.setItem('monize-bills-payee-ids', '["theirs"]');
    says('monize-bills-payee-ids', '["theirs"]');
    expect(result.current[0]).toEqual({ ...EMPTY_BILLS_FILTERS, payeeIds: ['theirs'] });

    act(() => result.current[1]({ ...result.current[0], type: 'bills' }));
    expect(localStorage.getItem('monize-bills-payee-ids')).toBe('["theirs"]');
  });

  it('remembers the other filters when storage refuses one', () => {
    const { result } = renderHook(() => useBillsFilters());
    // The test setup's storage is a mock already.
    const setItem = vi.mocked(localStorage.setItem);
    const store = setItem.getMockImplementation()!;
    setItem.mockImplementation((key, value) => {
      if (key === 'monize-bills-payee-ids') throw new Error('full');
      store(key, value);
    });
    act(() => result.current[1](FILTERS));
    setItem.mockImplementation(store);
    expect(renderHook(() => useBillsFilters()).result.current[0]).toEqual({ ...FILTERS, payeeIds: [] });
  });

  it('keeps its own filters while another tab only changes them', () => {
    const { result } = renderHook(() => useBillsFilters());
    act(() => result.current[1](FILTERS));
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'monize-bills-payee-ids', newValue: '["p9"]' }),
      );
    });
    expect(result.current[0]).toEqual(FILTERS);
  });

  it('is no filter where what was kept cannot be read', () => {
    localStorage.setItem('monize-bills-payee-ids', '[broken');
    localStorage.setItem('monize-bills-filter-type', '"bills"');
    expect(renderHook(() => useBillsFilters()).result.current[0]).toEqual({
      ...EMPTY_BILLS_FILTERS,
      type: 'bills',
    });
  });

  it("is another user's to have back, not the next one's to see", () => {
    const read = () => renderHook(() => useBillsFilters()).result.current;
    adoptUserLocalStorage('ann');
    const [, set] = read();
    act(() => set(FILTERS));
    adoptUserLocalStorage('ben');
    expect(read()[0]).toEqual(EMPTY_BILLS_FILTERS);
    adoptUserLocalStorage('ann');
    expect(read()[0]).toEqual(FILTERS);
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
