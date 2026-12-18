import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { accountStatementsApi } from './account-statements';

vi.mock('./api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const mockGet = apiClient.get as ReturnType<typeof vi.fn>;
const mockPost = apiClient.post as ReturnType<typeof vi.fn>;
const mockPatch = apiClient.patch as ReturnType<typeof vi.fn>;
const mockDelete = apiClient.delete as ReturnType<typeof vi.fn>;

describe('accountStatementsApi', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists an account statements', async () => {
    mockGet.mockResolvedValue({ data: [{ id: 's1' }] });
    await expect(accountStatementsApi.list('a1')).resolves.toEqual([{ id: 's1' }]);
    expect(mockGet).toHaveBeenCalledWith('/accounts/a1/statements', undefined);
  });

  it('narrows the list to one date', async () => {
    mockGet.mockResolvedValue({ data: [] });
    await accountStatementsApi.list('a1', '2026-10-31');
    expect(mockGet).toHaveBeenCalledWith('/accounts/a1/statements', {
      params: { statementDate: '2026-10-31' },
    });
  });

  it('reports a created row on 201 and an existing one on 200', async () => {
    mockPost.mockResolvedValueOnce({ status: 201, data: { id: 's1' } });
    const body = { statementDate: '2026-10-31', statementBalance: null };
    await expect(accountStatementsApi.ensure('a1', body)).resolves.toEqual({
      statement: { id: 's1' },
      created: true,
    });
    expect(mockPost).toHaveBeenCalledWith('/accounts/a1/statements', body);
    mockPost.mockResolvedValueOnce({ status: 200, data: { id: 's1' } });
    const again = await accountStatementsApi.ensure('a1', body);
    expect(again.created).toBe(false);
  });

  it('patches only what it is given', async () => {
    mockPatch.mockResolvedValue({ data: { id: 's1' } });
    await accountStatementsApi.update('s1', { statementBalance: null });
    expect(mockPatch).toHaveBeenCalledWith('/account-statements/s1', { statementBalance: null });
  });

  it('deletes a statement', async () => {
    mockDelete.mockResolvedValue({});
    await accountStatementsApi.remove('s1');
    expect(mockDelete).toHaveBeenCalledWith('/account-statements/s1');
  });
});
