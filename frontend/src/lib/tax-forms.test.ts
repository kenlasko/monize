import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { taxFormsApi } from './tax-forms';

vi.mock('./api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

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

  it('sends clearReferences only when asked', async () => {
    await taxFormsApi.delete('f1');
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1', { params: undefined });
    await taxFormsApi.delete('f1', true);
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1', { params: { clearReferences: true } });
    await taxFormsApi.deleteLine('f1', 'l1', true);
    expect(apiClient.delete).toHaveBeenLastCalledWith('/tax-forms/f1/lines/l1', {
      params: { clearReferences: true },
    });
  });
});
