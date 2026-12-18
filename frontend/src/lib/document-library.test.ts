import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { documentLibraryApi } from './document-library';

vi.mock('./api', () => ({
  default: { get: vi.fn() },
}));

describe('documentLibraryApi', () => {
  beforeEach(() => vi.clearAllMocks());

  it('list reads /attachments with the params and returns the body', async () => {
    const page = { data: [], pagination: { page: 2, limit: 25, total: 0, totalPages: 0, hasMore: false } };
    vi.mocked(apiClient.get).mockResolvedValue({ data: page });

    const result = await documentLibraryApi.list({
      page: 2,
      limit: 25,
      parentKind: 'warranty',
      search: 'receipt',
      sort: 'byteSize',
      order: 'asc',
    });

    expect(apiClient.get).toHaveBeenCalledWith('/attachments', {
      params: {
        page: 2,
        limit: 25,
        parentKind: 'warranty',
        search: 'receipt',
        sort: 'byteSize',
        order: 'asc',
      },
    });
    expect(result).toBe(page);
  });

  it('list sends an empty params object when none are given', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [] } });
    await documentLibraryApi.list();
    expect(apiClient.get).toHaveBeenCalledWith('/attachments', { params: {} });
  });

  it('list propagates a failure rather than answering an empty page', async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error('boom'));
    await expect(documentLibraryApi.list({})).rejects.toThrow('boom');
  });

  it('summary reads /attachments/summary', async () => {
    const summary = { totalItems: 0, totalBytes: 0 };
    vi.mocked(apiClient.get).mockResolvedValue({ data: summary });
    expect(await documentLibraryApi.summary()).toBe(summary);
    expect(apiClient.get).toHaveBeenCalledWith('/attachments/summary');
  });
});
