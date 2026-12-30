import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adoptTransactionFilters,
  SET_ASIDE_FILTERS_PREFIX,
  TRANSACTION_FILTER_OWNER_KEY,
} from './transaction-filter-owner';
import {
  ACCOUNT_STATUS_STORAGE_KEY,
  EMPTY_TRANSACTION_FILTERS,
  filtersFromStorage,
  rememberSavedFilterStatus,
  savedFilterStatusParams,
  saveFiltersToStorage,
} from './transaction-filters';

const ALICES = { ...EMPTY_TRANSACTION_FILTERS, search: 'clinic', payeeIds: ['p1'] };

function stored(): Record<string, string | null> {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '');
  return Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)]));
}

describe('adoptTransactionFilters', () => {
  beforeEach(() => localStorage.clear());

  it('gives another user no filter, and the first user theirs back', () => {
    adoptTransactionFilters('alice');
    saveFiltersToStorage(ALICES);
    localStorage.setItem(ACCOUNT_STATUS_STORAGE_KEY, '"closed"');
    rememberSavedFilterStatus('active');

    adoptTransactionFilters('bob');
    expect(filtersFromStorage()).toEqual(EMPTY_TRANSACTION_FILTERS);
    expect(localStorage.getItem(ACCOUNT_STATUS_STORAGE_KEY)).toBeNull();
    expect(savedFilterStatusParams().toString()).toBe('');
    saveFiltersToStorage({ ...EMPTY_TRANSACTION_FILTERS, search: 'rent' });

    adoptTransactionFilters('alice');
    expect(filtersFromStorage()).toEqual(ALICES);
    expect(localStorage.getItem(ACCOUNT_STATUS_STORAGE_KEY)).toBe('"closed"');
    expect(savedFilterStatusParams().get('accountStatus')).toBe('active');

    adoptTransactionFilters('bob');
    expect(filtersFromStorage().search).toBe('rent');
  });

  it('leaves the filters alone when the same user signs in again', () => {
    adoptTransactionFilters('alice');
    saveFiltersToStorage(ALICES);
    adoptTransactionFilters('alice');
    expect(filtersFromStorage()).toEqual(ALICES);
  });

  it('drops filters nobody is recorded as owning', () => {
    saveFiltersToStorage(ALICES);
    adoptTransactionFilters('bob');
    expect(filtersFromStorage()).toEqual(EMPTY_TRANSACTION_FILTERS);
    expect(JSON.stringify(stored())).not.toContain('clinic');
  });

  it.each(['not json', 'null', '{"monize-theme":"x","transactions.filter.search":7}'])(
    'restores nothing from a damaged copy: %s',
    (damaged) => {
      localStorage.setItem(`${SET_ASIDE_FILTERS_PREFIX}bob`, damaged);
      adoptTransactionFilters('bob');
      expect(stored()).toEqual({ [TRANSACTION_FILTER_OWNER_KEY]: 'bob' });
    },
  );

  it('still removes the previous filters when storage refuses writes', () => {
    adoptTransactionFilters('alice');
    saveFiltersToStorage(ALICES);
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => adoptTransactionFilters('bob')).not.toThrow();
    expect(filtersFromStorage()).toEqual(EMPTY_TRANSACTION_FILTERS);
    expect(localStorage.getItem(TRANSACTION_FILTER_OWNER_KEY)).toBeNull();
  });
});
