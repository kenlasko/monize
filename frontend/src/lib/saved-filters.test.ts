import { beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from './api';
import { clearAllCache } from './apiCache';
import {
  filterValues,
  sameFilterValues,
  savedFiltersApi,
  savedList,
  savedText,
} from './saved-filters';

vi.mock('./api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
const http = vi.mocked(apiClient);

describe('savedFiltersApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAllCache();
    http.get.mockResolvedValue({ data: [] });
    http.post.mockResolvedValue({ data: { id: 'a' } });
    http.patch.mockResolvedValue({ data: { id: 'a' } });
    http.delete.mockResolvedValue({ data: undefined });
  });

  it('asks once per surface until something is written', async () => {
    await savedFiltersApi.getAll('bills');
    await savedFiltersApi.getAll('bills');
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith('/saved-filters', { params: { surface: 'bills' } });

    const writes = [
      () => savedFiltersApi.create({ surface: 'bills', name: 'A', filters: { type: 'bills' } }),
      () => savedFiltersApi.update('a', { name: 'B' }),
      () => savedFiltersApi.delete('a'),
    ];
    for (const [done, write] of writes.entries()) {
      await write();
      await savedFiltersApi.getAll('bills');
      expect(http.get).toHaveBeenCalledTimes(done + 2);
    }
  });
});

describe('savedFiltersApi, refused', () => {
  it('reads the list again after a refused write: another device changed it', async () => {
    clearAllCache();
    http.get.mockResolvedValue({ data: [] });
    await savedFiltersApi.getAll('bills');
    const calls = http.get.mock.calls.length;
    http.delete.mockRejectedValueOnce(new Error('not found'));
    await expect(savedFiltersApi.delete('gone')).rejects.toThrow('not found');
    await savedFiltersApi.getAll('bills');
    expect(http.get).toHaveBeenCalledTimes(calls + 1);
  });
});

describe('saved filter values', () => {
  it('leaves out what says nothing', () => {
    expect(filterValues({ search: '', payeeIds: [], action: undefined, categoryIds: ['a'] })).toEqual({
      categoryIds: ['a'],
    });
  });

  it('reads a value it does not have as none', () => {
    expect(savedText({}, 'search')).toBe('');
    expect(savedList({}, 'payeeIds')).toEqual([]);
    // Names every object has are not filters.
    expect(savedText({}, 'toString')).toBe('');
  });

  it('compares lists whatever their order, and every name', () => {
    expect(sameFilterValues({ a: ['1', '2'], b: 'x' }, { b: 'x', a: ['2', '1'] })).toBe(true);
    expect(sameFilterValues({ a: ['1'] }, { a: ['1'], b: 'x' })).toBe(false);
    expect(sameFilterValues({ a: ['1'] }, { a: ['2'] })).toBe(false);
    expect(sameFilterValues({ a: 'x' }, { b: 'x' })).toBe(false);
  });
});
