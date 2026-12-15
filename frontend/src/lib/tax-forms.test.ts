import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { invalidateCache } from './apiCache';
import { taxFormsApi } from './tax-forms';

vi.mock('./api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('./apiCache', () => ({ invalidateCache: vi.fn() }));

describe('taxFormsApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    vi.mocked(apiClient.delete).mockResolvedValue({ data: { categoriesCleared: 2 } });
  });

  it('searches with trimmed text and omits an empty search', async () => {
    await taxFormsApi.getAll(' T1 ');
    expect(apiClient.get).toHaveBeenLastCalledWith('/tax-forms', { params: { search: 'T1' } });
    await taxFormsApi.getAll('  ');
    expect(apiClient.get).toHaveBeenLastCalledWith('/tax-forms', { params: undefined });
  });

  it('clears references only when the confirmation showed something in use', async () => {
    await taxFormsApi.delete('f1');
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1', { params: undefined });
    await taxFormsApi.delete('f1', { categories: 0, retirementKinds: 0 });
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1', { params: undefined });
    expect(invalidateCache).not.toHaveBeenCalled();
    await taxFormsApi.delete('f1', { categories: 2, retirementKinds: 1 });
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1', {
      params: { clearReferences: true, expectedCategories: 2, expectedRetirementKinds: 1 },
    });
    expect(invalidateCache).toHaveBeenCalledWith('categories:');
  });

  it('clears a form or line only retirement plan kinds use, expecting no categories', async () => {
    await taxFormsApi.delete('f1', { categories: 0, retirementKinds: 2 });
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1', {
      params: { clearReferences: true, expectedCategories: 0, expectedRetirementKinds: 2 },
    });
    await taxFormsApi.deleteLine('f1', 'l1', { categories: 0, retirementKinds: 1 });
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1/lines/l1', {
      params: { clearReferences: true, expectedCategories: 0, expectedRetirementKinds: 1 },
    });
    await taxFormsApi.deleteLine('f1', 'l1', { categories: 3, retirementKinds: 0 });
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1/lines/l1', {
      params: { clearReferences: true, expectedCategories: 3, expectedRetirementKinds: 0 },
    });
  });

  it("never sends a kind count the list did not carry (an acting delegate's)", async () => {
    await taxFormsApi.delete('f1', { categories: 2 });
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1', {
      params: { clearReferences: true, expectedCategories: 2 },
    });
    await taxFormsApi.deleteLine('f1', 'l1', { categories: 0 });
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1/lines/l1', { params: undefined });
  });
});
