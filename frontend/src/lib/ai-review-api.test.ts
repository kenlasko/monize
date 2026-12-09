import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { aiReviewApi } from './ai-review-api';
import { getCached, setCache } from './apiCache';

vi.mock('./api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

describe('aiReviewApi', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the default view without a status', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ id: 'r-1' }] });
    expect(await aiReviewApi.list('open')).toEqual([{ id: 'r-1' }]);
    expect(apiClient.get).toHaveBeenCalledWith('/ai-review-requests', { params: undefined });
  });

  it('lists one status', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await aiReviewApi.list('proposed');
    expect(apiClient.get).toHaveBeenCalledWith('/ai-review-requests', { params: { status: 'proposed' } });
  });

  it('approves a batch with one POST of the ids and returns the per-request results', async () => {
    const answer = { results: [{ id: 'r-1', ok: true }, { id: 'r-2', ok: false, error: 'changed' }], approved: 1, failed: 1 };
    vi.mocked(apiClient.post).mockResolvedValue({ data: answer });
    expect(await aiReviewApi.approveBatch(['r-1', 'r-2'])).toEqual(answer);
    expect(apiClient.post).toHaveBeenCalledWith('/ai-review-requests/approve-batch', { ids: ['r-1', 'r-2'] });
  });

  it('drops every cached read after a batch approval, since each one writes its proposal (INV-CACHE-001)', async () => {
    setCache('accounts:all:false', [{ id: 'a-1' }]);
    vi.mocked(apiClient.post).mockResolvedValue({ data: { results: [], approved: 0, failed: 0 } });
    await aiReviewApi.approveBatch(['r-1']);
    expect(getCached('accounts:all:false')).toBeUndefined();
  });

  it('drops every cached read when the batch fails on the way back, since it may have committed', async () => {
    setCache('accounts:all:false', [{ id: 'a-1' }]);
    vi.mocked(apiClient.post).mockRejectedValue(new Error('timeout'));
    await expect(aiReviewApi.approveBatch(['r-1'])).rejects.toThrow('timeout');
    expect(getCached('accounts:all:false')).toBeUndefined();
  });

  it('posts a dismissal to the request', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'r-1', status: 'rejected' } });
    expect(await aiReviewApi.dismiss('r-1')).toEqual({ id: 'r-1', status: 'rejected' });
    expect(apiClient.post).toHaveBeenCalledWith('/ai-review-requests/r-1/dismiss');
  });
});
