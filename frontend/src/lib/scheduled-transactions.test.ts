import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { scheduledTransactionsApi } from './scheduled-transactions';
import { clearAllCache, getCached, setCache } from './apiCache';

vi.mock('./api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const PIN = { expectedOccurrenceDate: '2025-01-15', expectedOverrideId: null };

describe('scheduledTransactionsApi', () => {
  beforeEach(() => vi.clearAllMocks());

  it('create posts to /scheduled-transactions', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'st-1' } });
    const result = await scheduledTransactionsApi.create({ name: 'Rent' } as any);
    expect(apiClient.post).toHaveBeenCalledWith('/scheduled-transactions', { name: 'Rent' });
    expect(result.id).toBe('st-1');
  });

  it.each([['stored', true], ['refused, or unanswered', false]])(
    'reads the schedules from the server again after a What If plan was %s',
    async (_name, stored) => {
      const plan = { seen: [], scheduleChanges: [], occurrenceChanges: [], newSchedules: [] };
      for (const key of ['scheduled:all', 'accounts:all', 'categories:all']) setCache(key, [{ id: 'old' }], 60_000);
      if (stored) vi.mocked(apiClient.post).mockResolvedValue({ data: { changed: [], created: [] } });
      else vi.mocked(apiClient.post).mockRejectedValue(new Error('409'));
      await scheduledTransactionsApi.applyWhatIf(plan).catch(() => undefined);
      expect(apiClient.post).toHaveBeenCalledWith('/scheduled-transactions/what-if/apply', plan, { timeout: 120000 });
      expect(getCached('scheduled:all')).toBeUndefined();
      // A refusal may be about an account or a category that is gone.
      for (const key of ['accounts:all', 'categories:all']) expect(getCached(key) === undefined).toBe(!stored);
    },
  );

  it('getAll fetches /scheduled-transactions', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ id: 'st-1' }] });
    const result = await scheduledTransactionsApi.getAll();
    expect(apiClient.get).toHaveBeenCalledWith('/scheduled-transactions');
    expect(result).toHaveLength(1);
  });

  it('getDue fetches /scheduled-transactions/due', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await scheduledTransactionsApi.getDue();
    expect(apiClient.get).toHaveBeenCalledWith('/scheduled-transactions/due');
  });

  it('getUpcoming fetches with days param', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await scheduledTransactionsApi.getUpcoming(14);
    expect(apiClient.get).toHaveBeenCalledWith('/scheduled-transactions/upcoming', {
      params: { days: 14 },
    });
  });

  it('getUpcoming without days passes undefined', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    await scheduledTransactionsApi.getUpcoming();
    expect(apiClient.get).toHaveBeenCalledWith('/scheduled-transactions/upcoming', {
      params: undefined,
    });
  });

  it('getById fetches /scheduled-transactions/:id', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { id: 'st-1' } });
    await scheduledTransactionsApi.getById('st-1');
    expect(apiClient.get).toHaveBeenCalledWith('/scheduled-transactions/st-1');
  });

  it('update patches /scheduled-transactions/:id', async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { id: 'st-1' } });
    await scheduledTransactionsApi.update('st-1', { name: 'Updated' } as any);
    expect(apiClient.patch).toHaveBeenCalledWith('/scheduled-transactions/st-1', { name: 'Updated' });
  });

  it('delete calls DELETE /scheduled-transactions/:id', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue({});
    await scheduledTransactionsApi.delete('st-1');
    expect(apiClient.delete).toHaveBeenCalledWith('/scheduled-transactions/st-1');
  });

  it('post posts to /scheduled-transactions/:id/post', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'st-1' } });
    const data = {
      expectedOccurrenceDate: '2025-01-15',
      expectedOverrideId: null,
      transactionDate: '2025-01-15',
    };
    await scheduledTransactionsApi.post('st-1', data);
    expect(apiClient.post).toHaveBeenCalledWith('/scheduled-transactions/st-1/post', data);
  });

  it('skip posts to /scheduled-transactions/:id/skip', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'st-1' } });
    const pin = { expectedOccurrenceDate: '2025-01-15', expectedOverrideId: 'ovr-1' };
    await scheduledTransactionsApi.skip('st-1', pin);
    expect(apiClient.post).toHaveBeenCalledWith('/scheduled-transactions/st-1/skip', pin);
  });

  it('getOverrides fetches overrides list', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [{ id: 'o-1' }] });
    const result = await scheduledTransactionsApi.getOverrides('st-1');
    expect(apiClient.get).toHaveBeenCalledWith('/scheduled-transactions/st-1/overrides');
    expect(result).toHaveLength(1);
  });

  it('getOverrideByDate fetches override for specific date', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { id: 'o-1' } });
    await scheduledTransactionsApi.getOverrideByDate('st-1', '2025-02-01');
    expect(apiClient.get).toHaveBeenCalledWith('/scheduled-transactions/st-1/overrides/date/2025-02-01');
  });

  it.each(['', null])('getOverrideByDate answers null for a payment never edited (body %j)', async (data) => {
    vi.mocked(apiClient.get).mockResolvedValue({ data });
    expect(await scheduledTransactionsApi.getOverrideByDate('st-1', '2025-02-01')).toBeNull();
  });

  it('createOverride posts override data', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'o-1' } });
    await scheduledTransactionsApi.createOverride('st-1', { amount: 500 } as any);
    expect(apiClient.post).toHaveBeenCalledWith('/scheduled-transactions/st-1/overrides', { amount: 500 });
  });

  it('getOverride fetches specific override', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { id: 'o-1' } });
    await scheduledTransactionsApi.getOverride('st-1', 'o-1');
    expect(apiClient.get).toHaveBeenCalledWith('/scheduled-transactions/st-1/overrides/o-1');
  });

  it('updateOverride patches override', async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { id: 'o-1' } });
    await scheduledTransactionsApi.updateOverride('st-1', 'o-1', { amount: 600 } as any);
    expect(apiClient.patch).toHaveBeenCalledWith('/scheduled-transactions/st-1/overrides/o-1', { amount: 600 });
  });

  it('deleteOverride deletes specific override', async () => {
    vi.mocked(apiClient.delete).mockResolvedValue({});
    await scheduledTransactionsApi.deleteOverride('st-1', 'o-1');
    expect(apiClient.delete).toHaveBeenCalledWith('/scheduled-transactions/st-1/overrides/o-1');
  });

  // Regression: posting writes a real transaction, so the cached account
  // balances are stale the moment it returns. They were not being dropped, so
  // the Accounts page kept showing the pre-post balance for the two-minute TTL
  // -- navigating away and back did not help, because the page's refetch on
  // mount was served from the same cache. Only a browser reload cleared it.
  it('post drops the cached account and portfolio balances', async () => {
    clearAllCache();
    setCache('accounts:all:true', [{ id: 'a-1', currentBalance: 100 }], 120_000);
    setCache('investments:portfolioSummary', { total: 1 }, 120_000);

    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'st-1' } });
    await scheduledTransactionsApi.post('st-1', PIN);

    expect(getCached('accounts:all:true')).toBeUndefined();
    expect(getCached('investments:portfolioSummary')).toBeUndefined();
  });

  it('skip leaves balance caches alone -- it writes no transaction', async () => {
    clearAllCache();
    setCache('accounts:all:true', [{ id: 'a-1' }], 120_000);

    vi.mocked(apiClient.post).mockResolvedValue({ data: { id: 'st-1' } });
    await scheduledTransactionsApi.skip('st-1', PIN);

    expect(getCached('accounts:all:true')).toEqual([{ id: 'a-1' }]);
  });
});
